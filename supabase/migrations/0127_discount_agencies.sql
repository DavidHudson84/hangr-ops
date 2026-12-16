-- Agency customers (17 Dec 2026, David): drop-off agents such as Lonely Sock and Manor Lakes get an automatic
-- commission discount (FreeFlow Discount at a fixed %). They are not misuse, so they're kept out of
-- Discount checks, the by-staff table, the marketing report's misuse count and the discount report.
create table if not exists public.discount_agencies (
  org_id uuid not null references orgs(id) on delete cascade,
  customer_id uuid not null references customers(id) on delete cascade,
  rate_pct numeric, note text,
  added_by uuid default auth.uid(), added_at timestamptz not null default now(),
  primary key (org_id, customer_id));
alter table public.discount_agencies enable row level security;
drop policy if exists dag_admin on public.discount_agencies;
create policy dag_admin on public.discount_agencies for all using (is_org_admin(org_id)) with check (is_org_admin(org_id));
drop policy if exists viewer_read on public.discount_agencies;
create policy viewer_read on public.discount_agencies for select using (org_id = any ((select app.reader_org_ids())::uuid[]));
revoke all on public.discount_agencies from anon;
grant select, insert, update, delete on public.discount_agencies to authenticated;

-- leave agency customers out of the checks view
do $$ declare d text := pg_get_viewdef('public.v_discount_checks'::regclass, true); begin
  if position('discount_agencies' in d) = 0 then
    d := replace(d, 'WHERE dl.discount <> 0::numeric',
      'WHERE dl.discount <> 0::numeric AND NOT (EXISTS ( SELECT 1 FROM discount_agencies ag WHERE ag.org_id = dl.org_id AND ag.customer_id = ol.customer_id))');
    if position('discount_agencies' in d) = 0 then raise exception 'v_discount_checks: filter not placed'; end if;
    execute 'create or replace view public.v_discount_checks with (security_invoker = true) as ' || d;
  end if;
end $$;

-- and out of the discount report
do $$ declare d text := pg_get_functiondef('public.discount_report(uuid,date,date)'::regprocedure); begin
  if position('discount_agencies' in d) = 0 then
    d := replace(d, 'where dl.org_id = p_org and dl.period_end between p_from and p_to',
      'where dl.org_id = p_org and dl.period_end between p_from and p_to and not exists (select 1 from order_lines oa join discount_agencies ag on ag.org_id = oa.org_id and ag.customer_id = oa.customer_id where oa.receipt = dl.receipt)');
    if position('discount_agencies' in d) = 0 then raise exception 'discount_report: filter not placed'; end if;
    execute d;
  end if;
end $$;

-- the agencies David named, plus the other agents on a fixed commission and the Holiday Inn crew (7.5% hotel commission)
insert into public.discount_agencies (org_id, customer_id, rate_pct, note, added_by)
select o.id, c.id, x.rate, 'Agency commission', null
  from orgs o, (values
    ('a4b34892-c753-48ec-9f8e-881cc233891a'::uuid, 50), ('35ad0788-904e-4f69-be9b-1dea0cc76dd2'::uuid, 40),
    ('84eb1e27-864d-4916-b163-d0b849376c83'::uuid, 30), ('3aba7e66-4a3d-4f36-9422-adeda81366e3'::uuid, 35),
    ('156271a4-bc8f-4fa1-bb76-1b61fe03e4e1'::uuid, 30), ('e1f631ac-13b4-41a9-b5bc-fd77ed08e5d2'::uuid, 30),
    ('033aedfa-75e0-4019-963a-b99fdd54159e'::uuid, 7.5)) x(cid, rate)
  join customers c on c.id = x.cid
 where o.slug = 'master' and c.org_id = o.id
on conflict do nothing;
