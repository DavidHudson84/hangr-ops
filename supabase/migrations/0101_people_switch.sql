-- 0101 One People record (single login, the "One People record" joining idea, 11 Dec 2026).
-- Switching a person off in Admin > People removes every Hangr login and PIN they hold in this business at once:
-- Ops access and invites, Lab membership, SameDay office access, invites, driver and plant PINs (sessions revoked),
-- Consultant membership, and signs them out on every device. What was removed is saved on the person, so
-- Switch back on puts it all back. David's decisions: a leaver in Employment Hero (end date passed) is switched off
-- automatically the next morning; a new starter is only listed ("New on the payroll") for an admin to add.

-- Which Consultant business belongs to which Ops business (Consultant has no org column of its own).
create table if not exists public.consultant_orgs (business_id uuid primary key, org_id uuid not null references orgs(id) on delete cascade);
alter table public.consultant_orgs enable row level security;
insert into public.consultant_orgs values ('ef20a756-12b5-4154-9f6a-0644155423f6', 'ac49e05b-ba30-4e0e-922d-b3556025cb48') on conflict do nothing;

alter table public.people add column if not exists switched_off_at timestamptz;
alter table public.people add column if not exists switched_off_by text;
alter table public.people add column if not exists switched_off_reason text;
alter table public.people add column if not exists switched_off_saved jsonb;

create table if not exists public.people_events (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references orgs(id) on delete cascade,
  person_id uuid references people(id) on delete set null, person_name text, at timestamptz not null default now(),
  action text not null check (action in ('off', 'on', 'added')), reason text, by_name text, detail jsonb);
alter table public.people_events enable row level security;
drop policy if exists reader_read on public.people_events;
create policy reader_read on public.people_events for select to authenticated
  using (org_id = any ((select app.reader_org_ids())::uuid[]) or org_id = any ((select app.admin_org_ids())::uuid[]));

-- every Hangr login (auth user id) that belongs to the person: the ones tied to them in step 1, plus their sign-in email
create or replace function app.person_user_ids(p_person uuid) returns uuid[] language sql stable security definer set search_path = public, app as $$
  select coalesce(array_agg(distinct u), '{}') from (
    select l.external_id::uuid u from person_logins l
     where l.person_id = p_person and l.system in ('ops_user', 'lab_member', 'sameday_user', 'consultant_user')
       and l.external_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    union select au.id from people p join auth.users au on lower(au.email) = lower(p.email) where p.id = p_person and p.email is not null) x
  where u is not null $$;

create or replace function app.person_off(p_person uuid, p_reason text, p_by text) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare p record; uids uuid[]; sd uuid[]; cb uuid[]; saved jsonb; drv uuid[]; crw uuid[]; lab_ids uuid[];
begin
  select * into p from people where id = p_person for update;
  if p.id is null then raise exception 'Person not found.'; end if;
  if not p.active then return p.switched_off_saved; end if;
  uids := app.person_user_ids(p_person);
  if exists (select 1 from platform_admins where user_id = any(uids)) then raise exception 'The platform owner can''t be switched off.'; end if;
  sd := array(select business_id from sameday_orgs where org_id = p.org_id);
  cb := array(select business_id from consultant_orgs where org_id = p.org_id);
  drv := array(select external_id::uuid from person_logins where person_id = p_person and system = 'sameday_driver');
  crw := array(select external_id::uuid from person_logins where person_id = p_person and system = 'sameday_crew')
      || array(select id from sameday.crew where eh_employee_id is not null and eh_employee_id = p.eh_employee_id and business_id = any(sd));
  saved := jsonb_build_object(
    'memberships', (select coalesce(jsonb_agg(to_jsonb(m)), '[]') from memberships m where m.org_id = p.org_id and m.user_id = any(uids)),
    'invites', (select coalesce(jsonb_agg(to_jsonb(i)), '[]') from invites i where i.org_id = p.org_id and i.used_at is null
                 and (lower(i.email) = lower(p.email) or i.id::text in (select external_id from person_logins where person_id = p_person and system = 'ops_invite'))),
    'lab_members', (select coalesce(jsonb_agg(to_jsonb(l)), '[]') from lab_members l where l.org_id = p.org_id and l.user_id = any(uids)),
    'sameday_admins', (select coalesce(jsonb_agg(to_jsonb(a)), '[]') from sameday.admins a where a.business_id = any(sd) and a.user_id = any(uids)),
    'sameday_invites', (select coalesce(jsonb_agg(to_jsonb(i)), '[]') from sameday.invites i where i.business_id = any(sd) and i.accepted_at is null and lower(i.email) = lower(p.email)),
    'consultant_memberships', (select coalesce(jsonb_agg(to_jsonb(c)), '[]') from consultant.memberships c where c.business_id = any(cb) and c.user_id = any(uids)),
    'drivers', (select coalesce(jsonb_agg(id), '[]') from sameday.drivers where id = any(drv) and is_active),
    'crew', (select coalesce(jsonb_agg(distinct id), '[]') from sameday.crew where id = any(crw) and is_active));
  delete from memberships where org_id = p.org_id and user_id = any(uids);
  delete from invites where id in (select (x->>'id')::uuid from jsonb_array_elements(saved->'invites') x);
  delete from lab_members where org_id = p.org_id and user_id = any(uids);
  delete from sameday.admins where business_id = any(sd) and user_id = any(uids);
  delete from sameday.invites where business_id = any(sd) and accepted_at is null and lower(email) = lower(p.email);
  delete from consultant.memberships where business_id = any(cb) and user_id = any(uids);
  update sameday.drivers set is_active = false, updated_at = now() where id = any(drv);
  update sameday.crew set is_active = false, updated_at = now() where id = any(crw);
  update sameday.driver_sessions set revoked_at = now() where driver_id = any(drv) and revoked_at is null;
  update sameday.crew_sessions set revoked_at = now() where crew_id = any(crw) and revoked_at is null;
  -- signed out everywhere, unless the login still has access to another business
  delete from auth.sessions s where s.user_id = any(uids)
    and not exists (select 1 from memberships m where m.user_id = s.user_id)
    and not exists (select 1 from lab_members l where l.user_id = s.user_id)
    and not exists (select 1 from sameday.admins a where a.user_id = s.user_id)
    and not exists (select 1 from consultant.memberships c where c.user_id = s.user_id);
  update people set active = false, switched_off_at = now(), switched_off_by = p_by, switched_off_reason = p_reason,
    switched_off_saved = saved, updated_at = now() where id = p_person;
  insert into people_events (org_id, person_id, person_name, action, reason, by_name, detail) values (p.org_id, p.id, p.full_name, 'off', p_reason, p_by, saved);
  return saved;
end $$;

create or replace function app.person_on(p_person uuid, p_by text) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare p record; s jsonb;
begin
  select * into p from people where id = p_person for update;
  if p.id is null then raise exception 'Person not found.'; end if;
  if p.active then return null; end if;
  s := coalesce(p.switched_off_saved, '{}');
  insert into memberships select * from jsonb_populate_recordset(null::memberships, coalesce(s->'memberships', '[]')) on conflict do nothing;
  insert into invites select * from jsonb_populate_recordset(null::invites, coalesce(s->'invites', '[]')) on conflict do nothing;
  insert into lab_members select * from jsonb_populate_recordset(null::lab_members, coalesce(s->'lab_members', '[]')) on conflict do nothing;
  insert into sameday.admins select * from jsonb_populate_recordset(null::sameday.admins, coalesce(s->'sameday_admins', '[]')) on conflict do nothing;
  insert into sameday.invites select * from jsonb_populate_recordset(null::sameday.invites, coalesce(s->'sameday_invites', '[]')) on conflict do nothing;
  insert into consultant.memberships select * from jsonb_populate_recordset(null::consultant.memberships, coalesce(s->'consultant_memberships', '[]')) on conflict do nothing;
  update sameday.drivers set is_active = true, updated_at = now() where id in (select (x #>> '{}')::uuid from jsonb_array_elements(coalesce(s->'drivers', '[]')) x);
  update sameday.crew set is_active = true, updated_at = now() where id in (select (x #>> '{}')::uuid from jsonb_array_elements(coalesce(s->'crew', '[]')) x);
  update people set active = true, switched_off_at = null, switched_off_by = null, switched_off_reason = null, switched_off_saved = null, updated_at = now() where id = p_person;
  insert into people_events (org_id, person_id, person_name, action, by_name, detail) values (p.org_id, p.id, p.full_name, 'on', p_by, s);
  return s;
end $$;

-- Admin > People: switch off / back on
create or replace function public.people_switch(p_person uuid, p_on boolean, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare o uuid := (select org_id from people where id = p_person);
begin
  if o is null or not is_org_admin(o) then raise exception 'Only an admin of this business can switch people off or on.'; end if;
  if p_on then return app.person_on(p_person, app.crm_me()); end if;
  return app.person_off(p_person, coalesce(nullif(btrim(p_reason), ''), 'Switched off by hand'), app.crm_me());
end $$;

-- Leavers: anyone whose Employment Hero end date has passed, switched off the next morning (pg_cron below)
create or replace function app.people_leavers_run() returns int language plpgsql security definer set search_path = public, app as $$
declare r record; n int := 0; t date := (now() at time zone 'Australia/Melbourne')::date;
begin
  for r in select p.id, ls.end_date from people p join labour_staff ls on ls.org_id = p.org_id and ls.eh_employee_id = p.eh_employee_id
            where p.active and ls.end_date is not null and ls.end_date < t loop
    begin
      perform app.person_off(r.id, 'Left the payroll (Employment Hero end date ' || to_char(r.end_date, 'DD Mon YYYY') || ')', 'Employment Hero');
      n := n + 1;
    exception when others then
      raise warning 'people_leavers_run: % not switched off: %', r.id, sqlerrm;  -- one failure never blocks the others
    end;
  end loop;
  return n;
end $$;
select cron.unschedule(jobid) from cron.job where jobname = 'people-leavers-daily';
select cron.schedule('people-leavers-daily', '30 20 * * *', $$select app.people_leavers_run()$$);  -- 7:30am AEDT / 6:30am AEST, after the 6:15 labour pull

-- Starters: on the payroll in Employment Hero, not yet in Everyone in Hangr
create or replace function public.people_starters(p_org uuid) returns jsonb language plpgsql stable security definer set search_path = public, app as $$
begin
  if not (is_org_admin(p_org) or is_org_reader(p_org)) then raise exception 'Not allowed.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('eh_employee_id', ls.eh_employee_id, 'name', ls.name, 'start_date', ls.start_date,
            'section', (select section from labour_locations ll where ll.org_id = ls.org_id and ll.eh_location_id = ls.home_location_id), 'role_note', ls.role_note) order by ls.start_date desc nulls last), '[]')
    from labour_staff ls where ls.org_id = p_org and ls.end_date is null
      and not exists (select 1 from people p where p.org_id = ls.org_id and p.eh_employee_id = ls.eh_employee_id));
end $$;
create or replace function public.people_add_starter(p_org uuid, p_eh bigint, p_kind text default 'floor') returns uuid
language plpgsql security definer set search_path = public, app as $$
declare v uuid; nm text;
begin
  if not is_org_admin(p_org) then raise exception 'Only an admin can add people.'; end if;
  select name into nm from labour_staff where org_id = p_org and eh_employee_id = p_eh and end_date is null;
  if nm is null then raise exception 'Not on the payroll.'; end if;
  insert into people (org_id, full_name, eh_employee_id, kind) values (p_org, nm, p_eh, coalesce(p_kind, 'floor'))
  on conflict (org_id, eh_employee_id) where eh_employee_id is not null do nothing returning id into v;
  if v is not null then insert into people_events (org_id, person_id, person_name, action, by_name) values (p_org, v, nm, 'added', app.crm_me()); end if;
  return v;
end $$;

-- Monday email (loader key): switched off or on in the last 7 days, and starters waiting
create or replace function public.people_monday(p_org uuid, p_key text) returns jsonb language plpgsql stable security definer set search_path = public, app as $$
begin
  perform app.check_upload(p_org, p_key);
  return jsonb_build_object(
    'events', (select coalesce(jsonb_agg(jsonb_build_object('name', person_name, 'action', action, 'reason', reason, 'by', by_name, 'at', at) order by at), '[]')
               from people_events where org_id = p_org and at > now() - interval '7 days' and action in ('off', 'on')),
    'starters', (select coalesce(jsonb_agg(jsonb_build_object('name', ls.name, 'start_date', ls.start_date) order by ls.start_date desc nulls last), '[]')
               from labour_staff ls where ls.org_id = p_org and ls.end_date is null
                 and not exists (select 1 from people p where p.org_id = ls.org_id and p.eh_employee_id = ls.eh_employee_id)));
end $$;

revoke all on function app.person_off(uuid, text, text), app.person_on(uuid, text), app.people_leavers_run(), app.person_user_ids(uuid) from public, anon, authenticated;
revoke all on function public.people_switch(uuid, boolean, text), public.people_starters(uuid), public.people_add_starter(uuid, bigint, text), public.people_monday(uuid, text) from public, anon;
grant execute on function public.people_switch(uuid, boolean, text), public.people_starters(uuid), public.people_add_starter(uuid, bigint, text) to authenticated;
grant execute on function public.people_monday(uuid, text) to anon, authenticated;

-- v_people was built with p.* before the switched_off columns existed; rebuild it so the screen sees them
drop view if exists public.v_people;
create view public.v_people with (security_invoker = true) as
select p.*,
  coalesce((select jsonb_agg(jsonb_build_object('app', a.app, 'role', a.role, 'status', a.status) order by a.app, a.role)
            from person_apps a where a.person_id = p.id), '[]') as apps,
  coalesce((select jsonb_agg(jsonb_build_object('system', l.system, 'label', l.label) order by l.system)
            from person_logins l where l.person_id = p.id), '[]') as logins
from people p;
grant select on public.v_people to authenticated;
