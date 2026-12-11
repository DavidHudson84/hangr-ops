-- 0089 Hangr Marketing, step 0 and the SEO store (AIOS plans/2026-12-11-hangr-marketing.md).
-- Hangr runs each client's marketing from a workroom across all clients (platform owner + marketing_staff).
-- A client sees four screens in Ops: report, approvals, photos & news drop box, website enquiries.
-- Read policies never call a per-row function: org lists are worked out once per query.

-- 1. Modules switched on per business
create table if not exists public.org_modules (
  org_id uuid not null references public.orgs(id) on delete cascade,
  module text not null check (module in ('ops','labour','marketing','consultant','trainingday','lab')),
  level text,
  active boolean not null default true,
  note text,
  created_at timestamptz not null default now(),
  primary key (org_id, module));
alter table public.org_modules enable row level security;

-- 2. Hangr's own marketing staff (David is in by being platform owner)
create table if not exists public.marketing_staff (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text,
  added_at timestamptz not null default now());
alter table public.marketing_staff enable row level security;
revoke all on public.marketing_staff from anon, authenticated;

create or replace function app.is_marketer() returns boolean
language sql stable security definer set search_path = public, app as $$
  select is_platform_admin() or (app.mfa_ok() and exists (select 1 from marketing_staff where user_id = auth.uid())) $$;

-- businesses Hangr markets for, visible in the workroom
create or replace function app.workroom_org_ids() returns uuid[]
language sql stable security definer set search_path = public, app as $$
  select case when app.is_marketer() then
    (select coalesce(array_agg(org_id), '{}') from org_modules where module = 'marketing' and active)
  else '{}'::uuid[] end $$;

-- businesses whose client screens this login sees (admins, view-only and the marketing contact)
create or replace function app.mkt_client_org_ids() returns uuid[]
language sql stable security definer set search_path = public, app as $$
  select case when is_platform_admin() then
    (select coalesce(array_agg(org_id), '{}') from org_modules where module = 'marketing' and active)
  when app.mfa_ok() then
    (select coalesce(array_agg(distinct m.org_id), '{}') from memberships m
       join org_modules om on om.org_id = m.org_id and om.module = 'marketing' and om.active
      where m.user_id = auth.uid() and m.role in ('org_admin','viewer','marketing'))
  else '{}'::uuid[] end $$;

-- businesses where this login may approve and send us things (not view-only)
create or replace function app.mkt_actor_org_ids() returns uuid[]
language sql stable security definer set search_path = public, app as $$
  select case when is_platform_admin() then
    (select coalesce(array_agg(org_id), '{}') from org_modules where module = 'marketing' and active)
  when app.mfa_ok() then
    (select coalesce(array_agg(distinct m.org_id), '{}') from memberships m
       join org_modules om on om.org_id = m.org_id and om.module = 'marketing' and om.active
      where m.user_id = auth.uid() and m.role in ('org_admin','marketing'))
  else '{}'::uuid[] end $$;

create policy org_modules_read on public.org_modules for select
  using (org_id = any ((select app.member_org_ids())::uuid[]) or org_id = any ((select app.workroom_org_ids())::uuid[]));
create policy org_modules_write on public.org_modules for all
  using ((select is_platform_admin())) with check ((select is_platform_admin()));

-- marketing staff who aren't members still need the business names in the workroom
create policy orgs_read_marketer on public.orgs for select
  using (id = any ((select app.workroom_org_ids())::uuid[]));

-- 3. The client's marketing contact: a login that opens only the four client screens
alter table public.memberships drop constraint if exists memberships_role_check;
alter table public.memberships add constraint memberships_role_check
  check (role = any (array['org_admin','store_manager','va','viewer','marketing']));
alter table public.invites drop constraint if exists invites_role_check;
alter table public.invites add constraint invites_role_check
  check (role = any (array['platform','org_admin','store_manager','va','viewer','marketing']));

-- 4. Settings per client
create table if not exists public.mkt_settings (
  org_id uuid primary key references public.orgs(id) on delete cascade,
  standing_approval boolean not null default false,   -- client lets Hangr send without approving each item
  standing_by uuid, standing_at timestamptz,
  contact_name text, contact_email text,
  report_to text[] not null default '{}',
  notes text,                                          -- workroom only
  updated_at timestamptz not null default now());
alter table public.mkt_settings enable row level security;
create policy mkt_settings_read on public.mkt_settings for select
  using (org_id = any ((select app.mkt_client_org_ids())::uuid[]) or org_id = any ((select app.workroom_org_ids())::uuid[]));
create policy mkt_settings_work on public.mkt_settings for all
  using (org_id = any ((select app.workroom_org_ids())::uuid[])) with check (org_id = any ((select app.workroom_org_ids())::uuid[]));

-- 5. Things for the client to approve: texts, emails, posts, blogs, signage
create table if not exists public.mkt_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  kind text not null check (kind in ('sms','email','post','blog','signage','website','other')),
  title text not null,
  body text,
  media jsonb not null default '[]',      -- [{path, name}] in the marketing bucket
  channels text[] not null default '{}',  -- facebook, instagram, google ...
  due_at timestamptz,
  status text not null default 'draft' check (status in ('draft','awaiting','approved','changes','scheduled','done','cancelled')),
  client_note text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz);
create index if not exists mkt_items_org on public.mkt_items (org_id, status, due_at);
alter table public.mkt_items enable row level security;
create policy mkt_items_client_read on public.mkt_items for select
  using (status <> 'draft' and org_id = any ((select app.mkt_client_org_ids())::uuid[]));
create policy mkt_items_work on public.mkt_items for all
  using (org_id = any ((select app.workroom_org_ids())::uuid[])) with check (org_id = any ((select app.workroom_org_ids())::uuid[]));

-- 6. Photos and news the client sends us
create table if not exists public.mkt_dropbox (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  note text,
  files jsonb not null default '[]',
  status text not null default 'new' check (status in ('new','used','archived')),
  used_note text,
  created_by uuid default auth.uid(), created_by_email text default (auth.jwt() ->> 'email'),
  created_at timestamptz not null default now());
alter table public.mkt_dropbox enable row level security;
create policy mkt_dropbox_read on public.mkt_dropbox for select
  using (org_id = any ((select app.mkt_client_org_ids())::uuid[]) or org_id = any ((select app.workroom_org_ids())::uuid[]));
create policy mkt_dropbox_work on public.mkt_dropbox for all
  using (org_id = any ((select app.workroom_org_ids())::uuid[])) with check (org_id = any ((select app.workroom_org_ids())::uuid[]));

-- 7. Websites and their SEO audits
create table if not exists public.mkt_sites (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  url text not null unique,
  label text,
  audit boolean not null default true,
  max_pages int not null default 300,
  audit_day int not null default 1 check (audit_day between 1 and 28),
  requested_at timestamptz,                -- "Run now" in the workroom
  active boolean not null default true,
  created_at timestamptz not null default now());
alter table public.mkt_sites enable row level security;
create policy mkt_sites_read on public.mkt_sites for select
  using (org_id = any ((select app.mkt_client_org_ids())::uuid[]) or org_id = any ((select app.workroom_org_ids())::uuid[]));
create policy mkt_sites_work on public.mkt_sites for all
  using (org_id = any ((select app.workroom_org_ids())::uuid[])) with check (org_id = any ((select app.workroom_org_ids())::uuid[]));

create table if not exists public.mkt_seo_audits (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.mkt_sites(id) on delete cascade,
  org_id uuid not null references public.orgs(id) on delete cascade,
  run_at timestamptz not null default now(),
  score numeric, grade text,
  categories jsonb, issues jsonb, stats jsonb, site_checks jsonb, pagespeed jsonb, broken_links jsonb,
  pages int,
  source text not null default 'worker',
  report_md text,
  fixes_done jsonb not null default '{}');  -- issue key -> {by, at} ticked in the workroom
create index if not exists mkt_seo_audits_site on public.mkt_seo_audits (site_id, run_at desc);
alter table public.mkt_seo_audits enable row level security;
create policy mkt_seo_read on public.mkt_seo_audits for select
  using (org_id = any ((select app.mkt_client_org_ids())::uuid[]) or org_id = any ((select app.workroom_org_ids())::uuid[]));
create policy mkt_seo_work on public.mkt_seo_audits for update
  using (org_id = any ((select app.workroom_org_ids())::uuid[])) with check (org_id = any ((select app.workroom_org_ids())::uuid[]));

-- 8. Website enquiries (the submit function comes with the website template, step 7)
create table if not exists public.mkt_enquiries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  site_id uuid references public.mkt_sites(id) on delete set null,
  name text, email text, phone text, message text, source text,
  status text not null default 'new' check (status in ('new','done')),
  done_by uuid, done_at timestamptz,
  created_at timestamptz not null default now());
alter table public.mkt_enquiries enable row level security;
create policy mkt_enquiries_read on public.mkt_enquiries for select
  using (org_id = any ((select app.mkt_client_org_ids())::uuid[]) or org_id = any ((select app.workroom_org_ids())::uuid[]));
create policy mkt_enquiries_work on public.mkt_enquiries for all
  using (org_id = any ((select app.workroom_org_ids())::uuid[])) with check (org_id = any ((select app.workroom_org_ids())::uuid[]));

-- 9. Monthly reports (built in step 2)
create table if not exists public.mkt_reports (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  month date not null,
  title text, html text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (org_id, month));
alter table public.mkt_reports enable row level security;
create policy mkt_reports_read on public.mkt_reports for select
  using (org_id = any ((select app.mkt_client_org_ids())::uuid[]) or org_id = any ((select app.workroom_org_ids())::uuid[]));
create policy mkt_reports_work on public.mkt_reports for all
  using (org_id = any ((select app.workroom_org_ids())::uuid[])) with check (org_id = any ((select app.workroom_org_ids())::uuid[]));

-- 10. What the client can do
create or replace function public.mkt_me() returns jsonb
language sql stable security definer set search_path = public, app as $$
  select jsonb_build_object('marketer', app.is_marketer(),
    'client_orgs', to_jsonb(app.mkt_client_org_ids()), 'actor_orgs', to_jsonb(app.mkt_actor_org_ids())) $$;

create or replace function public.mkt_decide(p_item uuid, p_decision text, p_note text default null) returns void
language plpgsql security definer set search_path = public, app as $$
declare v_org uuid; v_status text;
begin
  if p_decision not in ('approved','changes') then raise exception 'Approve or ask for changes'; end if;
  select org_id, status into v_org, v_status from mkt_items where id = p_item;
  if v_org is null or not (v_org = any (app.mkt_actor_org_ids())) then raise exception 'not allowed'; end if;
  if v_status not in ('awaiting','changes','approved') then raise exception 'This one has already gone out or been withdrawn'; end if;
  update mkt_items set status = p_decision, client_note = nullif(trim(p_note), ''), decided_by = auth.uid(), decided_at = now(), updated_at = now()
   where id = p_item;
end $$;

create or replace function public.mkt_set_standing(p_org uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public, app as $$
begin
  if not (p_org = any (app.mkt_actor_org_ids())) then raise exception 'not allowed'; end if;
  insert into mkt_settings (org_id, standing_approval, standing_by, standing_at) values (p_org, p_on, auth.uid(), now())
  on conflict (org_id) do update set standing_approval = p_on, standing_by = auth.uid(), standing_at = now(), updated_at = now();
end $$;

create or replace function public.mkt_drop(p_org uuid, p_note text, p_files jsonb default '[]') returns uuid
language plpgsql security definer set search_path = public, app as $$
declare v uuid;
begin
  if not (p_org = any (app.mkt_actor_org_ids()) or p_org = any (app.workroom_org_ids())) then raise exception 'not allowed'; end if;
  if coalesce(trim(p_note), '') = '' and jsonb_array_length(coalesce(p_files, '[]')) = 0 then raise exception 'Add a note or a photo'; end if;
  insert into mkt_dropbox (org_id, note, files) values (p_org, nullif(trim(p_note), ''), coalesce(p_files, '[]')) returning id into v;
  return v;
end $$;

create or replace function public.mkt_enquiry_done(p_id uuid, p_done boolean default true) returns void
language plpgsql security definer set search_path = public, app as $$
declare v_org uuid;
begin
  select org_id into v_org from mkt_enquiries where id = p_id;
  if v_org is null or not (v_org = any (app.mkt_actor_org_ids()) or v_org = any (app.workroom_org_ids())) then raise exception 'not allowed'; end if;
  update mkt_enquiries set status = case when p_done then 'done' else 'new' end,
         done_by = case when p_done then auth.uid() end, done_at = case when p_done then now() end where id = p_id;
end $$;

-- workroom overview, one row per client
create or replace function public.mkt_workroom() returns jsonb
language sql stable security definer set search_path = public, app as $$
  select coalesce(jsonb_agg(x order by x->>'name'), '[]') from (
    select jsonb_build_object('org_id', o.id, 'name', o.name, 'level', om.level,
      'standing', coalesce(s.standing_approval, false),
      'awaiting', (select count(*) from mkt_items i where i.org_id = o.id and i.status = 'awaiting'),
      'changes', (select count(*) from mkt_items i where i.org_id = o.id and i.status = 'changes'),
      'drafts', (select count(*) from mkt_items i where i.org_id = o.id and i.status = 'draft'),
      'new_drops', (select count(*) from mkt_dropbox d where d.org_id = o.id and d.status = 'new'),
      'new_enquiries', (select count(*) from mkt_enquiries e where e.org_id = o.id and e.status = 'new'),
      'sites', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'url', t.url, 'label', t.label,
                  'score', a.score, 'prev', a2.score, 'run_at', a.run_at, 'requested_at', t.requested_at) order by t.url), '[]')
                from mkt_sites t
                left join lateral (select score, run_at from mkt_seo_audits where site_id = t.id order by run_at desc limit 1) a on true
                left join lateral (select score from mkt_seo_audits where site_id = t.id order by run_at desc offset 1 limit 1) a2 on true
               where t.org_id = o.id and t.active)) x
    from orgs o join org_modules om on om.org_id = o.id and om.module = 'marketing' and om.active
    left join mkt_settings s on s.org_id = o.id
    where o.id = any (app.workroom_org_ids())) q $$;

-- 11. Hangr's scheduled workers (GitHub Actions in the private hangr-workers repo) use a key; only its sha256 is here
create table if not exists app.worker_keys (name text primary key, key_hash text not null, created_at timestamptz not null default now());
revoke all on app.worker_keys from anon, authenticated;
create or replace function app.worker_ok(p_key text) returns boolean
language sql stable security definer set search_path = public, app, extensions as $$
  select p_key is not null and exists (select 1 from app.worker_keys where key_hash = encode(extensions.digest(p_key, 'sha256'), 'hex')) $$;

-- sites due an audit: asked for in the workroom, or none yet this Melbourne month and today is on/after its audit day
create or replace function public.mkt_seo_due(p_key text) returns table (site_id uuid, url text, max_pages int, previous_score numeric)
language plpgsql security definer set search_path = public, app as $$
declare v_today date := (now() at time zone 'Australia/Melbourne')::date;
begin
  if not app.worker_ok(p_key) then raise exception 'worker key not valid'; end if;
  return query
  select t.id, t.url, t.max_pages, (select a.score from mkt_seo_audits a where a.site_id = t.id order by a.run_at desc limit 1)
    from mkt_sites t join org_modules om on om.org_id = t.org_id and om.module = 'marketing' and om.active
   where t.active and t.audit
     and (t.requested_at is not null
          or (extract(day from v_today) >= t.audit_day
              and not exists (select 1 from mkt_seo_audits a where a.site_id = t.id
                               and (a.run_at at time zone 'Australia/Melbourne')::date >= date_trunc('month', v_today)::date)))
   order by t.requested_at nulls last, t.url;
end $$;

create or replace function public.mkt_seo_ingest(p_key text, p_site uuid, p_result jsonb, p_md text default null, p_source text default 'worker') returns uuid
language plpgsql security definer set search_path = public, app as $$
declare v_org uuid; v uuid;
begin
  if not app.worker_ok(p_key) then raise exception 'worker key not valid'; end if;
  select org_id into v_org from mkt_sites where id = p_site;
  if v_org is null then raise exception 'unknown site'; end if;
  insert into mkt_seo_audits (site_id, org_id, run_at, score, grade, categories, issues, stats, site_checks, pagespeed, broken_links, pages, source, report_md)
  values (p_site, v_org, coalesce((p_result ->> 'generated_at')::timestamptz, now()), (p_result ->> 'score')::numeric, p_result ->> 'grade',
          p_result -> 'categories', p_result -> 'issues', p_result -> 'stats', p_result -> 'site_checks', p_result -> 'pagespeed',
          p_result -> 'broken_links', (p_result -> 'stats' ->> 'pages_crawled')::int, coalesce(p_source, 'worker'), p_md)
  returning id into v;
  update mkt_sites set requested_at = null where id = p_site;
  return v;
end $$;

revoke execute on function public.mkt_seo_due(text), public.mkt_seo_ingest(text, uuid, jsonb, text, text) from public;
grant execute on function public.mkt_seo_due(text), public.mkt_seo_ingest(text, uuid, jsonb, text, text) to anon, authenticated;
revoke execute on function public.mkt_me(), public.mkt_decide(uuid, text, text), public.mkt_set_standing(uuid, boolean),
  public.mkt_drop(uuid, text, jsonb), public.mkt_enquiry_done(uuid, boolean), public.mkt_workroom() from public, anon;
grant execute on function public.mkt_me(), public.mkt_decide(uuid, text, text), public.mkt_set_standing(uuid, boolean),
  public.mkt_drop(uuid, text, jsonb), public.mkt_enquiry_done(uuid, boolean), public.mkt_workroom() to authenticated;

-- 12. Private bucket for photos and finished artwork: <org_id>/<anything>
insert into storage.buckets (id, name, public) values ('marketing', 'marketing', false) on conflict (id) do nothing;
create policy marketing_files_read on storage.objects for select to authenticated
  using (bucket_id = 'marketing' and ((storage.foldername(name))[1] = any ((select app.mkt_client_org_ids())::text[])
                                      or (storage.foldername(name))[1] = any ((select app.workroom_org_ids())::text[])));
create policy marketing_files_add on storage.objects for insert to authenticated
  with check (bucket_id = 'marketing' and ((storage.foldername(name))[1] = any ((select app.mkt_actor_org_ids())::text[])
                                           or (storage.foldername(name))[1] = any ((select app.workroom_org_ids())::text[])));
create policy marketing_files_del on storage.objects for delete to authenticated
  using (bucket_id = 'marketing' and (storage.foldername(name))[1] = any ((select app.workroom_org_ids())::text[]));

-- 13. Master Dry Cleaners is Hangr's first marketing client (its own site and Dr Drapes')
insert into public.org_modules (org_id, module, level, note)
select id, m, case when m = 'marketing' then 'full' end, 'David''s own business'
  from public.orgs, unnest(array['ops','labour','marketing']) m where slug = 'master'
on conflict do nothing;
insert into public.mkt_sites (org_id, url, label, max_pages)
select id, u, l, 300 from public.orgs, (values ('https://masterdrycleaners.com.au', 'Master Dry Cleaners'), ('https://drdrapes.com.au', 'Dr Drapes')) v(u, l)
 where slug = 'master' on conflict (url) do nothing;
