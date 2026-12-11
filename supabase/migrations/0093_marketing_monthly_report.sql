-- 0093 Hangr Marketing monthly report (plan step 2).
-- A draft is built for every client early each month (mkt-report function), Hangr adds a few lines of its
-- own and publishes it; only then does the client see it, and it is emailed to mkt_settings.report_to.
alter table public.mkt_reports add column if not exists figures jsonb;
alter table public.mkt_reports add column if not exists summary text;      -- Hangr's own words: what we did, what's next
alter table public.mkt_reports add column if not exists published_at timestamptz;
alter table public.mkt_reports add column if not exists published_by uuid;
alter table public.mkt_reports add column if not exists sent_to text[];
alter table public.mkt_reports add column if not exists updated_at timestamptz not null default now();

-- clients see published reports only; the workroom sees drafts too
drop policy if exists mkt_reports_read on public.mkt_reports;
create policy mkt_reports_read on public.mkt_reports for select
  using ((published_at is not null and org_id = any ((select app.mkt_client_org_ids())::uuid[]))
         or org_id = any ((select app.workroom_org_ids())::uuid[]));

-- Everything the report says about one client's month. Totals only: no customer names or numbers.
-- Texts are counted in the month they went out, with their results (orders in the 30 days after) against the
-- customers held back from the same message.
create or replace function public.mkt_month_figures(p_org uuid, p_month date)
returns jsonb language plpgsql volatile security definer set search_path = public, app as $$
declare
  m0 date := date_trunc('month', p_month)::date;
  m1 date := (date_trunc('month', p_month) + interval '1 month')::date;
  v jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and not (p_org = any (app.workroom_org_ids()) or p_org = any (app.mkt_client_org_ids())) then
    raise exception 'not allowed';
  end if;

  create temp table if not exists _mo (like v_sms_outcomes) on commit drop;
  truncate _mo;
  insert into _mo select * from v_sms_outcomes o
   where o.org_id = p_org and o.category not in ('test', 'announcement')
     and (o.at at time zone 'Australia/Melbourne')::date >= (m0 - interval '1 month')::date
     and (o.at at time zone 'Australia/Melbourne')::date < m1;

  v := jsonb_build_object('org', (select name from orgs where id = p_org), 'month', m0,
    'orders_loaded_to', (select max(order_date) from customer_orders where org_id = p_org));

  -- texts: this month and last month, totals
  v := v || jsonb_build_object('texts', (select coalesce(jsonb_object_agg(p, t), '{}') from (
    select p, jsonb_build_object(
      'sent', count(*) filter (where not is_control), 'held', count(*) filter (where is_control),
      'customers', count(distinct customer_id) filter (where not is_control),
      'cost', round(coalesce(sum(cost) filter (where not is_control), 0), 2),
      'ordered', count(*) filter (where not is_control and orders_30d > 0),
      'held_ordered', count(*) filter (where is_control and orders_30d > 0),
      'sales', round(coalesce(sum(sales_30d) filter (where not is_control), 0), 2),
      'held_sales', round(coalesce(sum(sales_30d) filter (where is_control), 0), 2),
      'redeemed', count(*) filter (where not is_control and redeemed > 0),
      'discount', round(coalesce(sum(discount_given) filter (where not is_control), 0), 2),
      'still_counting', count(*) filter (where window_to > (select max(order_date) from customer_orders where org_id = p_org)),
      'opted_out', count(*) filter (where not is_control and opted_out)) t
    from (select case when (at at time zone 'Australia/Melbourne')::date >= m0 then 'this' else 'last' end p, * from _mo) x
    group by p) y));

  -- texts by kind of message, this month
  v := v || jsonb_build_object('by_kind', (select coalesce(jsonb_agg(z order by z.sent desc), '[]') from (
    select case category when 'campaign' then 'Offers' when 'retention' then 'Come-back reminders' when 'onboarding' then 'New-customer welcome'
             when 'review' then 'Google review requests' when 'loyalty' then 'Loyalty' else initcap(category) end as kind,
           count(*) filter (where not is_control) sent, count(*) filter (where is_control) held,
           count(*) filter (where not is_control and orders_30d > 0) ordered, count(*) filter (where is_control and orders_30d > 0) held_ordered,
           round(coalesce(sum(sales_30d) filter (where not is_control), 0), 2) sales, round(coalesce(sum(sales_30d) filter (where is_control), 0), 2) held_sales,
           round(coalesce(sum(cost) filter (where not is_control), 0), 2) cost
      from _mo where (at at time zone 'Australia/Melbourne')::date >= m0 group by 1) z));

  -- customers: new, back after 6+ months away, active; and the same month last year
  v := v || jsonb_build_object('customers', (select jsonb_object_agg(p, t) from (
    select p, jsonb_build_object(
      'new', (select count(*) from customers c where c.org_id = p_org and not coalesce(c.is_commercial, false) and c.first_order >= a and c.first_order < b),
      'active', (select count(distinct o.customer_id) from customer_orders o join customers c on c.id = o.customer_id
                  where o.org_id = p_org and not coalesce(c.is_commercial, false) and o.order_date >= a and o.order_date < b),
      'came_back', (select count(*) from (select o.customer_id, min(o.order_date) d from customer_orders o join customers c on c.id = o.customer_id
                  where o.org_id = p_org and not coalesce(c.is_commercial, false) and o.order_date >= a and o.order_date < b group by 1) f
                  where exists (select 1 from customer_orders p2 where p2.customer_id = f.customer_id and p2.order_date < f.d)
                    and not exists (select 1 from customer_orders p2 where p2.customer_id = f.customer_id and p2.order_date < f.d and p2.order_date >= f.d - 182))) t
    from (values ('this', m0, m1), ('last_year', (m0 - interval '1 year')::date, (m1 - interval '1 year')::date)) w(p, a, b)) y));

  -- reviews and referrals
  v := v || jsonb_build_object(
    'reviews', jsonb_build_object(
      'asked', (select count(*) from _mo where category = 'review' and not is_control and (at at time zone 'Australia/Melbourne')::date >= m0),
      'logged', (select count(*) from reviews_log r where r.org_id = p_org and coalesce(r.review_date, r.created_at::date) >= m0 and coalesce(r.review_date, r.created_at::date) < m1),
      'avg', (select round(avg(rating), 1) from reviews_log r where r.org_id = p_org and coalesce(r.review_date, r.created_at::date) >= m0 and coalesce(r.review_date, r.created_at::date) < m1),
      'last_month', (select count(*) from reviews_log r where r.org_id = p_org and coalesce(r.review_date, r.created_at::date) >= (m0 - interval '1 month')::date and coalesce(r.review_date, r.created_at::date) < m0)),
    'referrals', jsonb_build_object(
      'logged', (select count(*) from referrals r where r.org_id = p_org and r.created_at >= m0 and r.created_at < m1),
      'first_orders', (select count(*) from referrals r where r.org_id = p_org and r.first_order_date >= m0 and r.first_order_date < m1),
      'value', (select round(coalesce(sum(first_order_value), 0), 2) from referrals r where r.org_id = p_org and r.first_order_date >= m0 and r.first_order_date < m1)));

  -- SEO: last check in or before the month, and the one before the month began
  v := v || jsonb_build_object('seo', (select coalesce(jsonb_agg(z order by z.label), '[]') from (
    select coalesce(s.label, s.url) label, s.url,
           (select jsonb_build_object('score', a.score, 'grade', a.grade, 'run_at', a.run_at, 'categories', a.categories, 'fixes_done', a.fixes_done,
                   'pages', coalesce((a.stats->>'pages_crawled')::int, null), 'issues', a.issues)
              from mkt_seo_audits a where a.site_id = s.id and (a.run_at at time zone 'Australia/Melbourne')::date < m1 order by a.run_at desc limit 1) now,
           (select a.score from mkt_seo_audits a where a.site_id = s.id and (a.run_at at time zone 'Australia/Melbourne')::date < m0 order by a.run_at desc limit 1) before
      from mkt_sites s where s.org_id = p_org and s.active) z));

  -- what Hangr did: items that went out or were finished in the month, and what's lined up
  v := v || jsonb_build_object(
    'done', (select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'title', title, 'channels', channels, 'when', coalesce(due_at, updated_at)) order by coalesce(due_at, updated_at)), '[]')
               from mkt_items where org_id = p_org and status in ('done', 'scheduled', 'approved')
                and coalesce(due_at, updated_at) >= m0 and coalesce(due_at, updated_at) < m1),
    'next', (select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'title', title, 'status', status, 'when', due_at) order by due_at nulls last), '[]')
               from mkt_items where org_id = p_org and status in ('awaiting', 'approved', 'scheduled', 'changes') and coalesce(due_at, updated_at) >= m1),
    'drops', (select count(*) from mkt_dropbox where org_id = p_org and created_at >= m0 and created_at < m1),
    'enquiries', (select count(*) from mkt_enquiries where org_id = p_org and created_at >= m0 and created_at < m1));
  return v;
end $$;
revoke all on function public.mkt_month_figures(uuid, date) from public, anon;
grant execute on function public.mkt_month_figures(uuid, date) to authenticated, service_role;

-- the clients whose report for a month hasn't been drafted yet (scheduler only)
create or replace function public.mkt_reports_due(p_month date)
returns table (org_id uuid, name text) language sql stable security definer set search_path = public, app as $$
  select o.id, o.name from orgs o join org_modules m on m.org_id = o.id and m.module = 'marketing' and m.active
   where not exists (select 1 from mkt_reports r where r.org_id = o.id and r.month = date_trunc('month', p_month)::date) $$;
revoke all on function public.mkt_reports_due(date) from public, anon, authenticated;
grant execute on function public.mkt_reports_due(date) to service_role;

-- 2nd of each month, about 9am Melbourne: draft last month's reports and tell David (re-runs on the 3rd-5th
-- only fill gaps, never redo a draft)
select cron.unschedule('hangr-marketing-reports') where exists (select 1 from cron.job where jobname = 'hangr-marketing-reports');
select cron.schedule('hangr-marketing-reports', '0 22 1-4 * *', $c$
  select net.http_post(
    url := 'https://pswvmkrtnantiwjoexyq.supabase.co/functions/v1/mkt-report',
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := jsonb_build_object('mode', 'cron', 'secret', (select cron_secret from app.report_settings where id = 1)))
$c$);
