-- 0091 Hangr Marketing: a business can have the marketing module without its staff seeing the client pages
-- (David's own businesses: he is the client, so MDC's admins and view-only logins don't get the menu).
alter table public.org_modules add column if not exists client_view boolean not null default true;
update public.org_modules set client_view = false
 where module = 'marketing' and org_id in (select id from public.orgs where slug = 'master');

create or replace function app.mkt_client_org_ids() returns uuid[]
language sql stable security definer set search_path = public, app as $$
  select case when is_platform_admin() then
    (select coalesce(array_agg(org_id), '{}') from org_modules where module = 'marketing' and active)
  when app.mfa_ok() then
    (select coalesce(array_agg(distinct m.org_id), '{}') from memberships m
       join org_modules om on om.org_id = m.org_id and om.module = 'marketing' and om.active and om.client_view
      where m.user_id = auth.uid() and m.role in ('org_admin','viewer','marketing'))
  else '{}'::uuid[] end $$;

create or replace function app.mkt_actor_org_ids() returns uuid[]
language sql stable security definer set search_path = public, app as $$
  select case when is_platform_admin() then
    (select coalesce(array_agg(org_id), '{}') from org_modules where module = 'marketing' and active)
  when app.mfa_ok() then
    (select coalesce(array_agg(distinct m.org_id), '{}') from memberships m
       join org_modules om on om.org_id = m.org_id and om.module = 'marketing' and om.active and om.client_view
      where m.user_id = auth.uid() and m.role in ('org_admin','marketing'))
  else '{}'::uuid[] end $$;
