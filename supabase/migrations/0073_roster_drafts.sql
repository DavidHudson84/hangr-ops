-- 0073 (4 Dec 2026): draft rosters built in Hangr Ops and sent to Employment Hero as UNPUBLISHED shifts.
-- Hangr never publishes. The EH payroll API has no delete for roster shifts, so a shift once sent is changed
-- from here (PUT) only while it's still unpublished, and removed by hand in Employment Hero.
-- The EH key lives in Supabase Vault ('eh_payroll_key'), set from the laptop by AIOS scripts/hangr_ops/eh_key_set.py
-- (loader key), readable only by the service role through eh_link_service().

create table if not exists public.eh_link (
  org_id uuid primary key references orgs(id) on delete cascade,
  business_id int not null,
  write_enabled boolean not null default false,   -- David's switch: nothing is sent while false
  updated_at timestamptz default now()
);
alter table public.eh_link enable row level security;
drop policy if exists eh_link_admin on public.eh_link;
create policy eh_link_admin on public.eh_link for select to authenticated
  using (org_id in (select o.id from orgs o where is_org_admin(o.id)));
drop policy if exists eh_link_admin_upd on public.eh_link;
create policy eh_link_admin_upd on public.eh_link for update to authenticated
  using (org_id in (select o.id from orgs o where is_org_admin(o.id)))
  with check (org_id in (select o.id from orgs o where is_org_admin(o.id)));
insert into public.eh_link (org_id, business_id)
  select id, 364805 from orgs where slug = 'master' on conflict do nothing;

create table if not exists public.roster_drafts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  week_start date not null,                -- Monday
  scope text not null,                     -- store code or 'plant'
  eh_employee_id int not null,
  eh_location_id int not null,
  work_date date not null,
  start_at timestamp not null,             -- Melbourne local time, as EH stores it
  end_at timestamp not null,
  break_min int not null default 0,        -- unpaid break, placed mid-shift
  notes text,
  status text not null default 'draft' check (status in ('draft', 'sent', 'edited', 'error', 'published')),
  eh_shift_id int,
  error text,
  sent_at timestamptz,
  updated_by uuid default auth.uid(),
  updated_at timestamptz default now(),
  check (end_at > start_at and end_at - start_at <= interval '14 hours'),
  check (break_min between 0 and 120)
);
create index if not exists roster_drafts_week on public.roster_drafts (org_id, week_start, scope);
alter table public.roster_drafts enable row level security;
drop policy if exists rd_read on public.roster_drafts;
create policy rd_read on public.roster_drafts for select to authenticated
  using (org_id in (select o.id from orgs o where is_org_admin(o.id)));
drop policy if exists rd_ins on public.roster_drafts;
create policy rd_ins on public.roster_drafts for insert to authenticated
  with check (org_id in (select o.id from orgs o where is_org_admin(o.id)) and status = 'draft' and eh_shift_id is null);
drop policy if exists rd_upd on public.roster_drafts;
create policy rd_upd on public.roster_drafts for update to authenticated
  using (org_id in (select o.id from orgs o where is_org_admin(o.id)) and status <> 'published')
  with check (org_id in (select o.id from orgs o where is_org_admin(o.id)));
drop policy if exists rd_del on public.roster_drafts;
create policy rd_del on public.roster_drafts for delete to authenticated
  using (org_id in (select o.id from orgs o where is_org_admin(o.id)) and eh_shift_id is null);

-- Screen edits can't touch what came back from EH; editing a sent shift marks it 'edited' (to be re-sent).
create or replace function app.roster_drafts_guard() returns trigger language plpgsql as $$
begin
  if coalesce(auth.role(), '') = 'service_role' then new.updated_at := now(); return new; end if;
  if tg_op = 'UPDATE' then
    new.eh_shift_id := old.eh_shift_id; new.sent_at := old.sent_at; new.org_id := old.org_id;
    if (new.start_at, new.end_at, new.break_min, new.eh_location_id, new.eh_employee_id, coalesce(new.notes, ''))
       is distinct from (old.start_at, old.end_at, old.break_min, old.eh_location_id, old.eh_employee_id, coalesce(old.notes, '')) then
      new.status := case when old.eh_shift_id is null then 'draft' else 'edited' end; new.error := null;
    else new.status := old.status; new.error := old.error; end if;
  end if;
  new.work_date := new.start_at::date; new.updated_by := auth.uid(); new.updated_at := now();
  return new;
end $$;
drop trigger if exists roster_drafts_guard on public.roster_drafts;
create trigger roster_drafts_guard before insert or update on public.roster_drafts
  for each row execute function app.roster_drafts_guard();

-- Key handling. Set from the laptop with the loader key; read only by the service role (Edge Function).
create or replace function public.eh_key_set(p_org uuid, p_eh_key text, p_key text)
returns jsonb language plpgsql security definer set search_path to 'public', 'app', 'vault' as $$
declare sid uuid;
begin
  if p_key is null then raise exception 'loader key needed'; end if;
  perform app.check_upload(p_org, p_key);
  select id into sid from vault.secrets where name = 'eh_payroll_key';
  if sid is null then perform vault.create_secret(p_eh_key, 'eh_payroll_key', 'Employment Hero payroll API key (roster drafts)');
  else perform vault.update_secret(sid, p_eh_key); end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.eh_key_set(uuid, text, text) from public, anon, authenticated;
grant execute on function public.eh_key_set(uuid, text, text) to anon;  -- loader calls with the publishable key; check_upload verifies p_key

create or replace function public.eh_link_service(p_org uuid)
returns jsonb language sql stable security definer set search_path to 'public', 'vault' as $$
  select jsonb_build_object('business_id', l.business_id, 'write_enabled', l.write_enabled,
    'key', (select decrypted_secret from vault.decrypted_secrets where name = 'eh_payroll_key'))
  from eh_link l where l.org_id = p_org $$;
revoke all on function public.eh_link_service(uuid) from public, anon, authenticated;
grant execute on function public.eh_link_service(uuid) to service_role;

-- Is a key stored? (admins see yes/no, never the key)
create or replace function public.eh_link_status(p_org uuid)
returns jsonb language sql stable security definer set search_path to 'public', 'vault' as $$
  select case when is_org_admin(p_org) then jsonb_build_object(
    'linked', exists (select 1 from eh_link where org_id = p_org),
    'write_enabled', coalesce((select write_enabled from eh_link where org_id = p_org), false),
    'key_set', exists (select 1 from vault.secrets where name = 'eh_payroll_key')) end $$;
revoke all on function public.eh_link_status(uuid) from public, anon;
grant execute on function public.eh_link_status(uuid) to authenticated;
