-- 0055 (30 Nov 2026): stores.repairs_hub (Seddon) and repairs_totals(store, from, to): group repair sales (Alterations-section
-- services at in-house stores, ex GST) against the Alterations team's weekly hours and wages, plus sales by store taking the work in.
-- Visible to the hub store's co-ordinator, readers and admins. Totals only. Applied via the Supabase MCP; source as applied:
alter table stores add column if not exists repairs_hub boolean not null default false;
update stores set repairs_hub = true where code = 'seddon' and org_id = (select id from orgs where slug = 'master');
-- function body: see pg_get_functiondef('public.repairs_totals(uuid,date,date)')
