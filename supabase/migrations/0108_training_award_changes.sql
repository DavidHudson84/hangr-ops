-- TrainingDay: re-train when the award changes (14 Dec 2026, David).
-- Courses whose content rests on the Dry Cleaning and Laundry Industry Award (MA000096) are marked award_linked.
-- When a new award variation is recorded and applied, every completion of those courses before that date stops
-- counting, so staff do them again within the course's due days. Award variations are found by the weekly
-- award watch (scheduled task `award-watch-weekly`), which also tells David what to update in Hangr Consultant.

alter table training.rules
  add column if not exists award_linked boolean not null default false,
  add column if not exists retrain_after timestamptz;

create table if not exists training.award_changes (
  id uuid primary key default gen_random_uuid(),
  award text not null default 'MA000096',
  ref text not null,                    -- FWC determination or decision, e.g. PR799280 or [2026] FWCFB 3500
  effective date,
  summary text,
  found_at timestamptz not null default now(),
  applied_at timestamptz,               -- when award-linked courses were set to re-train
  applied_note text,
  unique (award, ref)
);
alter table training.award_changes enable row level security;
revoke all on training.award_changes from anon, authenticated;

-- Already reflected in the policies written 14 Dec 2026 (consolidated award to 1 July 2026).
insert into training.award_changes (award, ref, effective, summary, applied_at, applied_note) values
  ('MA000096', 'PR799280', '2026-07-01', 'Annual Wage Review 2026 rates', now(), 'Baseline: policies written after this'),
  ('MA000096', 'PR799376', '2026-07-01', 'Annual Wage Review 2026 allowances', now(), 'Baseline: policies written after this'),
  ('MA000096', 'PR799531', '2026-07-01', 'Annual Wage Review 2026 schedule of rates', now(), 'Baseline: policies written after this')
on conflict do nothing;

-- Apply one recorded change: award-linked courses in every business re-train from now.
create or replace function training.apply_award_change(p_change uuid, p_note text default null)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update training.award_changes set applied_at = now(), applied_note = p_note
   where id = p_change and applied_at is null;
  if not found then raise exception 'Award change % not found or already applied', p_change; end if;
  update training.rules set retrain_after = now(), updated_at = now() where award_linked;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function training.apply_award_change(uuid, text) from public, anon, authenticated;

-- Standing: a completion before retrain_after no longer counts.
create or replace function training.standing(p_person uuid)
returns table (course_id uuid, slug text, title text, kind text, area text, minutes int, practical boolean,
  required boolean, why text, status text, done_at timestamptz, due_at timestamptz, expires_at timestamptz,
  quiz_at timestamptz, best_score int, signed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with me as (select id, org_id, created_at from public.people where id = p_person),
  cs as (select c.* from training.courses c, me where c.status = 'live' and (c.org_id is null or c.org_id = me.org_id)),
  req as (select * from training.required_ids(p_person)),
  ev as (
    select c.id course_id,
      (select max(at) from training.results x where x.person_id = p_person and x.course_id = c.id and x.passed and x.kind = 'quiz') quiz_at,
      (select max(score) from training.results x where x.person_id = p_person and x.course_id = c.id and x.kind = 'quiz') best_score,
      (select max(at) from training.results x where x.person_id = p_person and x.course_id = c.id and x.passed and x.kind = 'signoff') signed_at,
      (select max(at) from training.results x where x.person_id = p_person and x.course_id = c.id and x.passed and x.kind = 'read') read_at,
      (select max(at) from training.results x where x.person_id = p_person and x.course_id = c.id and x.passed and x.kind = 'imported') imp_at
    from cs c),
  done0 as (
    select c.id, ev.*, coalesce((c.body->>'practical')::boolean, false) practical,
      greatest(ev.imp_at, case
        when c.kind = 'guide' then ev.read_at
        when c.kind = 'checklist' then ev.signed_at
        when coalesce((c.body->>'practical')::boolean, false) then case when ev.quiz_at is not null and ev.signed_at is not null then greatest(ev.quiz_at, ev.signed_at) end
        else ev.quiz_at end) done_at
    from cs c join ev on ev.course_id = c.id),
  done as (
    select d.*, case when r.retrain_after is not null and d.done_at < r.retrain_after then null else d.done_at end done_ok
    from done0 d cross join me left join training.rules r on r.org_id = me.org_id and r.course_id = d.id)
  select c.id, c.slug, c.title, c.kind, c.area, c.minutes, d.practical,
    req.course_id is not null, req.why,
    case
      when d.done_ok is not null and r.refresh_months is not null and d.done_ok + make_interval(months => r.refresh_months) < now() then 'expired'
      when d.done_ok is not null and r.refresh_months is not null and d.done_ok + make_interval(months => r.refresh_months) < now() + interval '30 days' then 'expiring'
      when d.done_ok is not null then 'done'
      when c.kind = 'course' and d.practical and d.quiz_at is not null and (r.retrain_after is null or d.quiz_at >= r.retrain_after) then 'awaiting_signoff'
      when req.course_id is not null and r.due_days is not null
        and greatest(me.created_at, r.updated_at) + make_interval(days => r.due_days) < now() then 'overdue'
      when req.course_id is not null then 'due'
      else 'optional' end,
    d.done_ok,
    case when req.course_id is not null and r.due_days is not null then greatest(me.created_at, r.updated_at) + make_interval(days => r.due_days) end,
    case when d.done_ok is not null and r.refresh_months is not null then d.done_ok + make_interval(months => r.refresh_months) end,
    d.quiz_at, d.best_score, d.signed_at
  from cs c cross join me join done d on d.id = c.id
  left join req on req.course_id = c.id
  left join training.rules r on r.org_id = me.org_id and r.course_id = c.id
  order by (req.course_id is null), c.sort, c.title
$$;

-- MDC courses that rest on the award.
update training.rules r set award_linked = true
  from training.courses c
 where c.id = r.course_id and c.org_id = r.org_id
   and c.slug in ('policy-leave', 'policy-hours-and-timesheets', 'policy-performance-and-grievances');
