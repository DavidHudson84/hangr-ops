-- 0076: Hangr People (single login, step 1, 11 Dec 2026). One record per person per business, the apps they
-- have (or will have) and their role in each, and a link to every login or PIN they hold today in Ops, SameDay,
-- Lab and Consultant. Nothing here changes who can sign in yet: Ops access is still memberships, SameDay and
-- Consultant still have their own databases. Steps 2-4 move those apps across and make this the one list.
-- Plan: AIOS plans/2026-12-11-hangr-platform.md. Names and emails are loaded by SQL, never committed (public repo).

create table if not exists public.people (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  full_name text not null,
  eh_employee_id bigint,                       -- Employment Hero payroll id, when on the payroll
  email text,                                  -- the one email they sign in to Hangr with (null = PIN only)
  kind text not null default 'floor' check (kind in ('office', 'floor', 'external')),
  active boolean not null default true,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());
create unique index if not exists people_org_eh on public.people (org_id, eh_employee_id) where eh_employee_id is not null;
create unique index if not exists people_org_email on public.people (org_id, lower(email)) where email is not null;
alter table public.people enable row level security;

-- which apps a person has, and as what. status 'live' = they have it today; 'planned' = agreed, switched on
-- when that app moves onto the Hangr login. One row per role (a driver who also presses has two SameDay rows).
create table if not exists public.person_apps (
  person_id uuid not null references people(id) on delete cascade,
  org_id uuid not null references orgs(id) on delete cascade,
  app text not null check (app in ('ops', 'sameday', 'lab', 'consultant', 'trainingday')),
  role text not null,
  status text not null default 'live' check (status in ('live', 'planned')),
  updated_at timestamptz not null default now(),
  primary key (person_id, app, role));
alter table public.person_apps enable row level security;

-- every existing login or PIN, tied to its person, so steps 2 and 4 can move them without anyone being set up twice
create table if not exists public.person_logins (
  person_id uuid not null references people(id) on delete cascade,
  org_id uuid not null references orgs(id) on delete cascade,
  system text not null check (system in ('ops_user', 'ops_invite', 'lab_member', 'sameday_user', 'sameday_driver',
                                         'sameday_crew', 'consultant_user')),
  external_id text not null,                   -- user id / driver id / crew id in that app's database
  label text,                                  -- the email or display name it shows there
  note text,
  primary key (system, external_id));
alter table public.person_logins enable row level security;

-- admins change; admins and view-only readers see. Policies evaluate the org list once per query (0054 rule).
do $$ declare t text; begin
  foreach t in array array['people', 'person_apps', 'person_logins'] loop
    execute format('drop policy if exists reader_read on public.%I', t);
    execute format('create policy reader_read on public.%I for select to authenticated using (org_id = any ((select app.reader_org_ids())::uuid[]) or org_id = any ((select app.admin_org_ids())::uuid[]))', t);
    execute format('drop policy if exists admin_write on public.%I', t);
    execute format('create policy admin_write on public.%I for all to authenticated using (org_id = any ((select app.admin_org_ids())::uuid[])) with check (org_id = any ((select app.admin_org_ids())::uuid[]))', t);
  end loop;
end $$;

-- the People screen: one row per person with their apps rolled up, plus whether their Ops login exists
create or replace view public.v_people with (security_invoker = true) as
select p.*,
  coalesce((select jsonb_agg(jsonb_build_object('app', a.app, 'role', a.role, 'status', a.status) order by a.app, a.role)
            from person_apps a where a.person_id = p.id), '[]') as apps,
  coalesce((select jsonb_agg(jsonb_build_object('system', l.system, 'label', l.label) order by l.system)
            from person_logins l where l.person_id = p.id), '[]') as logins
from people p;
grant select on public.v_people to authenticated;
