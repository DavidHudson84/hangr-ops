-- TrainingDay: Compliance report (14 Dec 2026, David). For a WorkSafe or Fair Work audit: which policies and
-- training are in force, who has to do them, who has, who hasn't, and the evidence for every completion
-- (quiz score, who signed off and what they checked, or who marked it done and why), with the course version.
-- Admins and view-only (group manager / director) logins only; never PIN sessions.

create or replace function public.tr_compliance(p_from date default null, p_to date default null, p_token text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare w record; v_from date := coalesce(p_from, (now() at time zone 'Australia/Melbourne')::date - 365);
        v_to date := coalesce(p_to, (now() at time zone 'Australia/Melbourne')::date);
begin
  select * into w from training.who(p_token);
  if w.via <> 'email' or not (w.is_admin or w.is_reader) then raise exception 'Admins and managers only.'; end if;
  return (
  with ppl as (select p.id, p.full_name, p.kind from public.people p
                where p.org_id = w.org_id and p.active and p.kind in ('office','floor')),
  st as (select p.id person_id, p.full_name, s.* from ppl p cross join lateral training.standing(p.id) s),
  cs as (select c.* from training.courses c where c.status = 'live' and (c.org_id is null or c.org_id = w.org_id)),
  per_course as (
    select c.id, c.sort, c.title, c.area, c.kind, c.version, c.updated_at, c.source,
      coalesce(r.everyone, false) everyone, r.due_days, r.refresh_months, coalesce(r.award_linked, false) award_linked,
      (select jsonb_agg(distinct pos.title) from training.position_courses pc join public.positions pos on pos.id = pc.position_id
        where pc.course_id = c.id and pos.org_id = w.org_id) positions,
      count(st.person_id) filter (where st.required) req,
      count(st.person_id) filter (where st.required and st.status in ('done','expiring')) done,
      count(st.person_id) filter (where st.required and st.status in ('due','awaiting_signoff')) open,
      count(st.person_id) filter (where st.required and st.status = 'overdue') overdue,
      count(st.person_id) filter (where st.required and st.status = 'expired') expired,
      count(st.person_id) filter (where not st.required and st.status in ('done','expiring')) done_optional
    from cs c left join training.rules r on r.org_id = w.org_id and r.course_id = c.id
    left join st on st.course_id = c.id
    group by c.id, c.title, c.area, c.kind, c.version, c.updated_at, c.source, r.everyone, r.due_days, r.refresh_months, r.award_linked, c.sort)
  select jsonb_build_object(
    'org', (select name from public.orgs where id = w.org_id),
    'generated_at', now(), 'generated_by', w.name, 'from', v_from, 'to', v_to,
    'staff', (select count(*) from ppl),
    'courses', (select coalesce(jsonb_agg(to_jsonb(pc) order by pc.sort, pc.title), '[]') from per_course pc where pc.req > 0 or pc.done_optional > 0 or pc.everyone or pc.positions is not null),
    'gaps', (select coalesce(jsonb_agg(jsonb_build_object('person', st.full_name, 'course', st.title, 'status', st.status,
               'due_at', st.due_at, 'done_at', st.done_at, 'expires_at', st.expires_at) order by st.full_name, st.title), '[]')
             from st where st.required and st.status in ('overdue','expired')),
    'register', (select coalesce(jsonb_agg(jsonb_build_object(
               'at', x.at, 'person', p.full_name, 'course', c.title, 'area', c.area, 'kind', x.kind,
               'score', x.score, 'out_of', x.out_of, 'checks', x.checks, 'note', x.note,
               'by', coalesce(bp.full_name, case when x.by_user is not null then 'Admin login' end),
               'version', x.course_version, 'via', x.source) order by x.at desc), '[]')
             from training.results x
             join public.people p on p.id = x.person_id
             join training.courses c on c.id = x.course_id
             left join public.people bp on bp.id = x.by_person
             where x.org_id = w.org_id and x.passed
               and (x.at at time zone 'Australia/Melbourne')::date between v_from and v_to),
    'award_changes', (select coalesce(jsonb_agg(jsonb_build_object('ref', a.ref, 'effective', a.effective, 'summary', a.summary,
               'applied_at', a.applied_at) order by a.effective desc, a.ref), '[]') from training.award_changes a)));
end $$;
revoke all on function public.tr_compliance(date, date, text) from public, anon;
grant execute on function public.tr_compliance(date, date, text) to authenticated;
