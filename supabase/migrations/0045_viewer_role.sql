-- 0045: read-only "viewer" role (group manager, director, accountant).
-- Sees everything an org admin sees; changes nothing. Writes stay on is_org_admin / admin_org_ids.

alter table memberships drop constraint if exists memberships_role_check;
alter table memberships add constraint memberships_role_check check (role in ('org_admin','store_manager','va','viewer'));
alter table invites drop constraint if exists invites_role_check;
alter table invites add constraint invites_role_check check (role in ('platform','org_admin','store_manager','va','viewer'));

create or replace function public.is_org_reader(p_org uuid) returns boolean
language sql stable security definer set search_path = public, app as $$
  select is_org_admin(p_org) or (app.mfa_ok() and exists (select 1 from memberships where user_id = auth.uid() and org_id = p_org and role = 'viewer')) $$;
grant execute on function public.is_org_reader(uuid) to authenticated;

-- every store in the org is visible to a viewer
create or replace function public.visible_store_ids() returns setof uuid
language sql stable security definer set search_path = public, app as $$
  select s.id from stores s where app.mfa_ok() and (
         exists (select 1 from platform_admins where user_id = auth.uid())
      or exists (select 1 from memberships m where m.user_id = auth.uid() and m.org_id = s.org_id and m.role in ('org_admin','viewer'))
      or exists (select 1 from memberships m where m.user_id = auth.uid() and m.store_id = s.id and m.role = 'store_manager')) $$;

-- a viewer is a member, so can_see_org lets them INSERT referrals / reviews / do-not-contact. Stop that.
create or replace function public.can_edit_org(p_org uuid) returns boolean
language sql stable security definer set search_path = public, app as $$
  select is_platform_admin() or (app.mfa_ok() and exists (select 1 from memberships where user_id = auth.uid() and org_id = p_org and role <> 'viewer')) $$;
grant execute on function public.can_edit_org(uuid) to authenticated;
do $$ declare r record; begin
  for r in select tablename, policyname from pg_policies where schemaname = 'public' and cmd = 'INSERT' and with_check ilike '%can_see_org%' loop
    execute format('alter policy %I on public.%I with check (can_edit_org(org_id))', r.policyname, r.tablename);
  end loop;
end $$;

-- read policy on every org-scoped table (except invites)
do $$ declare t text; begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'invites'
             and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped) loop
    execute format('drop policy if exists viewer_read on public.%I', t);
    execute format('create policy viewer_read on public.%I for select to authenticated using (is_org_reader(org_id))', t);
  end loop;
end $$;
drop policy if exists viewer_read on public.program_runs;
create policy viewer_read on public.program_runs for select to authenticated
  using (exists (select 1 from marketing_programs m where m.id = program_runs.program_id and is_org_reader(m.org_id)));

-- read-only report functions: admin check becomes reader check
do $$ declare f record; d text; begin
  for f in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('account_health','customer_marketing_history','discount_checks','discount_report',
             'marketing_report','message_catalogue','offer_ab_results','parity_weeks','roster_plan','sales_yoy','sms_results',
             'store_week_report','campaign_preview','offer_preview','program_preview','preview_flows') loop
    d := pg_get_functiondef(f.oid);
    execute replace(d, 'is_org_admin(', 'is_org_reader(');
  end loop;
end $$;
