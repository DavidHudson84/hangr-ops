-- 0052-0054 (30 Nov 2026), applied as three migrations. Fixes the timeouts on store, customer and sales screens.
-- 0052/0053: the 7-day code age is read from the login token's amr claim (totp timestamp), not looked up per row.
create or replace function app.mfa_fresh() returns boolean
language sql stable set search_path = public, app as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and jsonb_path_exists(coalesce(auth.jwt(), '{}'::jsonb), '$.amr[*] ? (@.method == "totp" && @.timestamp > $t)',
                           jsonb_build_object('t', extract(epoch from now()) - 604800)) $$;
create or replace function app.mfa_ok() returns boolean
language sql stable security definer set search_path = public, app as $$
  select (coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
          and jsonb_path_exists(coalesce(auth.jwt(), '{}'::jsonb), '$.amr[*] ? (@.method == "totp" && @.timestamp > $t)',
                                jsonb_build_object('t', extract(epoch from now()) - 604800)))
      or not coalesce((select require_mfa from app.security_settings where id = 1), true) $$;

-- 0054: viewer_read policies (0045) called is_org_reader(org_id) on every row. Work out the reader's orgs once per query.
-- Rule for new policies: never call a per-row function in a read policy; use org_id = any((select app.reader_org_ids())::uuid[])
-- or store_id in (select visible_store_ids()).
create or replace function app.reader_org_ids() returns uuid[]
language sql stable security definer set search_path = public, app as $$
  select coalesce(array_agg(o.id), '{}') from orgs o where is_org_reader(o.id) $$;
grant execute on function app.reader_org_ids() to authenticated;
do $$ declare t text; begin
  for t in select tablename from pg_policies where schemaname = 'public' and policyname = 'viewer_read' and tablename <> 'program_runs' loop
    execute format('alter policy viewer_read on public.%I using (org_id = any ((select app.reader_org_ids())::uuid[]))', t);
  end loop;
end $$;
alter policy viewer_read on public.program_runs using (exists (select 1 from marketing_programs m where m.id = program_runs.program_id and m.org_id = any ((select app.reader_org_ids())::uuid[])));
alter policy reader_read on public.forecast_log using (org_id = any ((select app.reader_org_ids())::uuid[]));
alter policy reader_read on public.forecast_choice using (org_id = any ((select app.reader_org_ids())::uuid[]));
