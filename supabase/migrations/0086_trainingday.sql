-- Hangr TrainingDay (single login step 5, 11 Dec 2026). Plan: AIOS plans/2026-12-11-trainingday.md
-- Tables in schema `training`, closed to the browser. Everything goes through the public.tr_* functions
-- below, which work out who is asking: an email login (authenticator code required) or a SameDay PIN
-- session (crew or driver), which sees only that person's own training.

create schema if not exists training;
grant usage on schema training to service_role;

create table if not exists training.courses (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references public.orgs(id) on delete cascade,   -- null = Hangr's own library, shared
  slug text not null,
  kind text not null default 'course' check (kind in ('course','guide','checklist')),
  title text not null,
  blurb text,
  area text,
  minutes int,
  body jsonb not null default '{}'::jsonb,   -- lessons [{title, html}], questions [{q, a[], correct, why}], checks [text], practical
  pass_mark int not null default 80,
  status text not null default 'draft' check (status in ('draft','live','retired')),
  reviewed text,
  source text,
  sort int not null default 100,
  version int not null default 1,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create unique index if not exists courses_org_slug on training.courses
  (coalesce(org_id, '00000000-0000-0000-0000-000000000000'::uuid), slug);

create table if not exists training.rules (
  org_id uuid not null references public.orgs(id) on delete cascade,
  course_id uuid not null references training.courses(id) on delete cascade,
  everyone boolean not null default false,
  due_days int,
  refresh_months int,
  updated_at timestamptz not null default now(),
  primary key (org_id, course_id)
);

create table if not exists training.position_courses (
  org_id uuid not null references public.orgs(id) on delete cascade,
  position_id uuid not null references public.positions(id) on delete cascade,
  course_id uuid not null references training.courses(id) on delete cascade,
  primary key (position_id, course_id)
);

create table if not exists training.trainers (
  org_id uuid not null references public.orgs(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (org_id, person_id)
);

-- Never edited: a retake or refresher adds a row.
create table if not exists training.results (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  course_id uuid not null references training.courses(id) on delete cascade,
  kind text not null check (kind in ('quiz','read','signoff','imported')),
  passed boolean not null,
  score int,
  out_of int,
  answers jsonb,
  checks jsonb,
  note text,
  by_person uuid references public.people(id),
  by_user uuid,
  course_version int,
  source text,
  at timestamptz not null default now()
);
create index if not exists results_person on training.results (person_id, course_id, at desc);
create index if not exists results_org on training.results (org_id);

alter table training.courses enable row level security;
alter table training.rules enable row level security;
alter table training.position_courses enable row level security;
alter table training.trainers enable row level security;
alter table training.results enable row level security;
revoke all on all tables in schema training from public, anon, authenticated;
grant all on all tables in schema training to service_role;

-- Who is asking. PIN sessions resolve through SameDay; email logins need the authenticator code.
create or replace function training.who(p_token text default null)
returns table (person_id uuid, org_id uuid, name text, is_admin boolean, is_reader boolean, is_trainer boolean, via text)
language plpgsql volatile security definer set search_path = '' as $$
declare v_pid uuid; v_org uuid; v_ext uuid; v_via text; v_email text;
begin
  if coalesce(p_token, '') <> '' then
    begin
      v_ext := sameday.crew_from_token(p_token); v_via := 'crew';
    exception when others then
      v_ext := sameday.driver_from_token(p_token); v_via := 'driver';
    end;
    select l.person_id, l.org_id into v_pid, v_org from public.person_logins l
     where l.system = 'sameday_' || v_via and l.external_id = v_ext::text limit 1;
    if v_pid is null then raise exception 'Your PIN works, but it is not linked to a person yet. Ask the office.'; end if;
    return query select p.id, p.org_id, p.full_name, false, false,
      exists (select 1 from training.trainers t where t.person_id = p.id), v_via
      from public.people p where p.id = v_pid and p.active;
    return;
  end if;
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '28000'; end if;
  if not app.mfa_ok() then raise exception 'mfa_required' using errcode = '28000'; end if;
  select l.person_id, l.org_id into v_pid, v_org from public.person_logins l
   where l.system in ('ops_user','sameday_user','consultant_user','lab_member') and l.external_id = auth.uid()::text
   order by (l.system = 'ops_user') desc limit 1;
  if v_pid is null then
    select lower(email) into v_email from auth.users where id = auth.uid();
    select p.id, p.org_id into v_pid, v_org from public.people p where lower(p.email) = v_email and p.active limit 1;
  end if;
  if v_pid is null then raise exception 'This login is not linked to a person in Hangr yet. Ask David.'; end if;
  return query select p.id, p.org_id, p.full_name, public.is_org_admin(p.org_id),
    public.is_org_reader(p.org_id) or public.is_org_admin(p.org_id),
    exists (select 1 from training.trainers t where t.person_id = p.id), 'email'
    from public.people p where p.id = v_pid;
end $$;

-- Courses a person must do: required for everyone, or needed by a position they hold.
create or replace function training.required_ids(p_person uuid)
returns table (course_id uuid, why text) language sql stable security definer set search_path = '' as $$
  select r.course_id, 'Everyone' from training.rules r join public.people p on p.org_id = r.org_id
   where p.id = p_person and r.everyone
  union
  select pc.course_id, min(pos.title) from training.position_courses pc
    join public.positions pos on pos.id = pc.position_id
    join public.position_holders h on h.position_id = pc.position_id
    join public.people p on p.eh_employee_id = h.eh_employee_id and p.org_id = h.org_id
   where p.id = p_person group by pc.course_id
$$;

-- One person's standing on every live course they can see.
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
  done as (
    select c.id, ev.*, coalesce((c.body->>'practical')::boolean, false) practical,
      greatest(ev.imp_at, case
        when c.kind = 'guide' then ev.read_at
        when c.kind = 'checklist' then ev.signed_at
        when coalesce((c.body->>'practical')::boolean, false) then case when ev.quiz_at is not null and ev.signed_at is not null then greatest(ev.quiz_at, ev.signed_at) end
        else ev.quiz_at end) done_at
    from cs c join ev on ev.course_id = c.id)
  select c.id, c.slug, c.title, c.kind, c.area, c.minutes, d.practical,
    req.course_id is not null, req.why,
    case
      when d.done_at is not null and r.refresh_months is not null and d.done_at + make_interval(months => r.refresh_months) < now() then 'expired'
      when d.done_at is not null and r.refresh_months is not null and d.done_at + make_interval(months => r.refresh_months) < now() + interval '30 days' then 'expiring'
      when d.done_at is not null then 'done'
      when c.kind = 'course' and d.practical and d.quiz_at is not null then 'awaiting_signoff'
      when req.course_id is not null and r.due_days is not null
        and greatest(me.created_at, r.updated_at) + make_interval(days => r.due_days) < now() then 'overdue'
      when req.course_id is not null then 'due'
      else 'optional' end,
    d.done_at,
    case when req.course_id is not null and r.due_days is not null then greatest(me.created_at, r.updated_at) + make_interval(days => r.due_days) end,
    case when d.done_at is not null and r.refresh_months is not null then d.done_at + make_interval(months => r.refresh_months) end,
    d.quiz_at, d.best_score, d.signed_at
  from cs c cross join me join done d on d.id = c.id
  left join req on req.course_id = c.id
  left join training.rules r on r.org_id = me.org_id and r.course_id = c.id
  order by (req.course_id is null), c.sort, c.title
$$;

-- ---------- What the app calls ----------

-- Home: who I am and my courses.
create or replace function public.tr_home(p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare w record;
begin
  select * into w from training.who(p_token);
  return jsonb_build_object('me', jsonb_build_object('id', w.person_id, 'name', w.name, 'org_id', w.org_id,
      'is_admin', w.is_admin, 'is_reader', w.is_reader, 'is_trainer', w.is_trainer, 'via', w.via,
      'org', (select name from public.orgs where id = w.org_id)),
    'courses', coalesce((select jsonb_agg(to_jsonb(s)) from training.standing(w.person_id) s), '[]'::jsonb));
end $$;

-- One course to take. The quiz goes out without the right answers.
create or replace function public.tr_course(p_slug text, p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare w record; c training.courses; b jsonb;
begin
  select * into w from training.who(p_token);
  select * into c from training.courses x where x.slug = p_slug and (x.org_id is null or x.org_id = w.org_id)
    and (x.status = 'live' or w.is_admin) order by x.org_id nulls last limit 1;
  if c.id is null then raise exception 'Course not found.'; end if;
  b := c.body;
  if b ? 'questions' then
    b := jsonb_set(b, '{questions}', coalesce((select jsonb_agg(jsonb_build_object('q', q->'q', 'a', q->'a') order by o)
      from jsonb_array_elements(c.body->'questions') with ordinality t(q, o)), '[]'::jsonb));
  end if;
  return jsonb_build_object('id', c.id, 'slug', c.slug, 'kind', c.kind, 'title', c.title, 'blurb', c.blurb,
    'area', c.area, 'minutes', c.minutes, 'pass_mark', c.pass_mark, 'status', c.status, 'reviewed', c.reviewed,
    'source', c.source, 'version', c.version, 'body', b,
    'standing', (select to_jsonb(s) from training.standing(w.person_id) s where s.course_id = c.id));
end $$;

-- Mark a quiz in the database. Returns the score and, per question, right or wrong with the explanation.
create or replace function public.tr_submit_quiz(p_course uuid, p_answers int[], p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare w record; c training.courses; n int; ok int := 0; i int; q jsonb; fb jsonb := '[]'::jsonb; pct int; passed boolean;
begin
  select * into w from training.who(p_token);
  select * into c from training.courses where id = p_course and status = 'live' and (org_id is null or org_id = w.org_id);
  if c.id is null then raise exception 'Course not found.'; end if;
  n := coalesce(jsonb_array_length(c.body->'questions'), 0);
  if n = 0 then raise exception 'This course has no quiz.'; end if;
  if coalesce(array_length(p_answers, 1), 0) <> n then raise exception 'Answer every question first.'; end if;
  for i in 0 .. n - 1 loop
    q := c.body->'questions'->i;
    if p_answers[i + 1] = (q->>'correct')::int then ok := ok + 1; end if;
    fb := fb || jsonb_build_object('right', p_answers[i + 1] = (q->>'correct')::int, 'why', q->'why');
  end loop;
  pct := round(100.0 * ok / n); passed := pct >= c.pass_mark;
  insert into training.results (org_id, person_id, course_id, kind, passed, score, out_of, answers, course_version, source)
  values (w.org_id, w.person_id, c.id, 'quiz', passed, ok, n, to_jsonb(p_answers), c.version, w.via);
  return jsonb_build_object('score', ok, 'out_of', n, 'percent', pct, 'passed', passed, 'pass_mark', c.pass_mark, 'feedback', fb,
    'standing', (select to_jsonb(s) from training.standing(w.person_id) s where s.course_id = c.id));
end $$;

-- "I've read this" for a guide.
create or replace function public.tr_mark_read(p_course uuid, p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare w record;
begin
  select * into w from training.who(p_token);
  if not exists (select 1 from training.courses where id = p_course and kind = 'guide' and status = 'live' and (org_id is null or org_id = w.org_id))
    then raise exception 'Guide not found.'; end if;
  insert into training.results (org_id, person_id, course_id, kind, passed, source) values (w.org_id, w.person_id, p_course, 'read', true, w.via);
  return (select to_jsonb(s) from training.standing(w.person_id) s where s.course_id = p_course);
end $$;

-- Trainer signs off a hands-on skill. Never your own, unless you are the business owner (platform admin).
create or replace function public.tr_signoff(p_person uuid, p_course uuid, p_checks jsonb, p_passed boolean, p_note text default null,
  p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare w record; c training.courses;
begin
  select * into w from training.who(p_token);
  if not w.is_trainer and not public.is_platform_admin() then raise exception 'Only a trainer can sign off.'; end if;
  if p_person = w.person_id and not public.is_platform_admin() then raise exception 'You cannot sign off your own training.'; end if;
  if not exists (select 1 from public.people where id = p_person and org_id = w.org_id) then raise exception 'Person not found.'; end if;
  select * into c from training.courses where id = p_course and (org_id is null or org_id = w.org_id);
  if c.id is null then raise exception 'Course not found.'; end if;
  insert into training.results (org_id, person_id, course_id, kind, passed, checks, note, by_person, by_user, course_version, source)
  values (w.org_id, p_person, c.id, 'signoff', p_passed, p_checks, nullif(trim(p_note), ''), w.person_id, auth.uid(), c.version, w.via);
  return (select to_jsonb(s) from training.standing(p_person) s where s.course_id = p_course);
end $$;

-- The matrix: active people down, courses across. Trainers, admins and view-only logins.
create or replace function public.tr_matrix(p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare w record;
begin
  select * into w from training.who(p_token);
  if not (w.is_trainer or w.is_reader or w.is_admin) then raise exception 'Not allowed.'; end if;
  return jsonb_build_object(
    'courses', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'slug', c.slug, 'title', c.title, 'kind', c.kind,
        'practical', coalesce((c.body->>'practical')::boolean, false), 'checks', c.body->'checks') order by c.sort, c.title), '[]')
      from training.courses c where c.status = 'live' and (c.org_id is null or c.org_id = w.org_id)),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'kind', p.kind,
        'trainer', exists (select 1 from training.trainers t where t.person_id = p.id),
        'positions', (select jsonb_agg(distinct pos.title) from public.position_holders h join public.positions pos on pos.id = h.position_id
                       where h.eh_employee_id = p.eh_employee_id and h.org_id = p.org_id),
        'cells', (select jsonb_object_agg(s.course_id, jsonb_build_object('status', s.status, 'required', s.required,
                    'done_at', s.done_at, 'due_at', s.due_at, 'expires_at', s.expires_at, 'score', s.best_score))
                  from training.standing(p.id) s)) order by p.full_name), '[]')
      from public.people p where p.org_id = w.org_id and p.active and p.kind in ('office','floor')));
end $$;

-- Setup screen data and saves (admins).
create or replace function public.tr_setup(p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare w record;
begin
  select * into w from training.who(p_token);
  if not w.is_admin then raise exception 'Admins only.'; end if;
  return jsonb_build_object(
    'courses', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'slug', c.slug, 'title', c.title, 'kind', c.kind, 'status', c.status,
        'library', c.org_id is null, 'everyone', coalesce(r.everyone, false), 'due_days', r.due_days, 'refresh_months', r.refresh_months,
        'positions', (select coalesce(jsonb_agg(pc.position_id), '[]') from training.position_courses pc where pc.course_id = c.id and pc.org_id = w.org_id))
        order by c.sort, c.title), '[]')
      from training.courses c left join training.rules r on r.course_id = c.id and r.org_id = w.org_id
      where (c.org_id is null and c.status <> 'retired') or c.org_id = w.org_id),
    'positions', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'area', area) order by area, sort, title), '[]')
      from public.positions where org_id = w.org_id),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'kind', p.kind,
        'trainer', exists (select 1 from training.trainers t where t.person_id = p.id)) order by p.full_name), '[]')
      from public.people p where p.org_id = w.org_id and p.active and p.kind in ('office','floor')));
end $$;

create or replace function public.tr_set_rule(p_course uuid, p_everyone boolean, p_due_days int, p_refresh_months int, p_positions uuid[])
returns void language plpgsql volatile security definer set search_path = '' as $$
declare w record;
begin
  select * into w from training.who(null);
  if not w.is_admin then raise exception 'Admins only.'; end if;
  if not exists (select 1 from training.courses where id = p_course and (org_id is null or org_id = w.org_id)) then raise exception 'Course not found.'; end if;
  insert into training.rules (org_id, course_id, everyone, due_days, refresh_months)
  values (w.org_id, p_course, coalesce(p_everyone, false), nullif(p_due_days, 0), nullif(p_refresh_months, 0))
  on conflict (org_id, course_id) do update set everyone = excluded.everyone, due_days = excluded.due_days,
    refresh_months = excluded.refresh_months, updated_at = now();
  delete from training.position_courses where org_id = w.org_id and course_id = p_course;
  insert into training.position_courses (org_id, position_id, course_id)
  select w.org_id, x, p_course from unnest(coalesce(p_positions, '{}')) x
   where exists (select 1 from public.positions where id = x and org_id = w.org_id);
end $$;

create or replace function public.tr_set_trainer(p_person uuid, p_on boolean) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare w record;
begin
  select * into w from training.who(null);
  if not w.is_admin then raise exception 'Admins only.'; end if;
  if not exists (select 1 from public.people where id = p_person and org_id = w.org_id) then raise exception 'Person not found.'; end if;
  if p_on then insert into training.trainers (org_id, person_id) values (w.org_id, p_person) on conflict do nothing;
  else delete from training.trainers where org_id = w.org_id and person_id = p_person; end if;
end $$;

-- Approve (go live), back to draft, or retire a business's own course. Library courses are Hangr's.
create or replace function public.tr_set_status(p_course uuid, p_status text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare w record;
begin
  select * into w from training.who(null);
  if not w.is_admin then raise exception 'Admins only.'; end if;
  if p_status not in ('draft','live','retired') then raise exception 'Bad status.'; end if;
  update training.courses set status = p_status, updated_at = now(), updated_by = auth.uid()
   where id = p_course and (org_id = w.org_id or (org_id is null and public.is_platform_admin()));
  if not found then raise exception 'Course not found.'; end if;
end $$;

-- PIN sign-in, reusing SameDay's: the picker and login for crew and drivers.
create or replace function public.tr_pin_people(p_business_slug text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'via', x.via) order by x.name), '[]')
  from (select c.id, c.display_name name, 'crew' via from sameday.crew c join sameday.businesses b on b.id = c.business_id
         where b.slug = p_business_slug and b.is_active and c.is_active and c.pin_hash is not null
        union all
        select d.id, d.display_name, 'driver' from sameday.drivers d join sameday.businesses b on b.id = d.business_id
         where b.slug = p_business_slug and b.is_active and d.is_active and d.pin_hash is not null) x
$$;

revoke all on function training.who(text), training.required_ids(uuid), training.standing(uuid) from public, anon, authenticated;
revoke all on function public.tr_home(text), public.tr_course(text,text), public.tr_submit_quiz(uuid,int[],text),
  public.tr_mark_read(uuid,text), public.tr_signoff(uuid,uuid,jsonb,boolean,text,text), public.tr_matrix(text),
  public.tr_setup(text), public.tr_set_rule(uuid,boolean,int,int,uuid[]), public.tr_set_trainer(uuid,boolean),
  public.tr_set_status(uuid,text), public.tr_pin_people(text) from public;
-- PIN users arrive without a Supabase login, so the reading and doing functions are open to anon;
-- each one checks the PIN session or the login itself. Setup changes need a signed-in admin.
grant execute on function public.tr_home(text), public.tr_course(text,text), public.tr_submit_quiz(uuid,int[],text),
  public.tr_mark_read(uuid,text), public.tr_signoff(uuid,uuid,jsonb,boolean,text,text), public.tr_matrix(text),
  public.tr_setup(text), public.tr_pin_people(text) to anon, authenticated;
grant execute on function public.tr_set_rule(uuid,boolean,int,int,uuid[]), public.tr_set_trainer(uuid,boolean),
  public.tr_set_status(uuid,text) to authenticated;
