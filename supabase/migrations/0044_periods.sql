-- 0044: reporting periods (last week / last month / 3 months / 12 months) for the customer and order cards.
-- Every window ends at the latest Customer Orders date loaded (orgs.orders_as_of), so a late upload never
-- shows as an empty week. All are security invoker: RLS decides which stores a login sees.

-- Order sizes and tiers: current window of p_days vs the same window a year earlier (default 84 = 12 weeks, as before)
drop function if exists public.dash_order_mix(uuid);
create or replace function public.dash_order_mix(p_org uuid, p_days int default 84)
returns table(store_id uuid, kind text, period text, label text, sort integer, orders bigint, sales numeric)
language sql stable set search_path = public as $$
  with asof as (select coalesce(orders_as_of, current_date) d from orgs where id = p_org),
  o as (
    select o.store_id, o.sales, c.id cust,
      case when o.order_date > a.d - p_days then 'cur'
           when o.order_date > a.d - 364 - p_days and o.order_date <= a.d - 364 then 'ly' end period
    from customer_orders o join customers c on c.id = o.customer_id, asof a
    where o.org_id = p_org and not c.is_commercial and coalesce(o.status,'') <> 'Void' and o.sales > 0
      and o.order_date > a.d - 364 - p_days),
  b as (
    select store_id, period, sales,
      case when sales < 20 then 1 when sales < 30 then 2 when sales < 50 then 3 when sales < 80 then 4 when sales < 150 then 5 else 6 end band
    from o where period is not null)
  select store_id, 'band', period,
         (array['Under $20','$20–30','$30–50','$50–80','$80–150','$150+'])[band], band, count(*), round(sum(sales),2)
  from b group by store_id, period, band
  union all
  select o.store_id, 'tier', 'cur', v.tier,
         case v.tier when 'VIP' then 1 when 'Regular' then 2 when 'Casual' then 3 else 4 end, count(*), round(sum(o.sales),2)
  from o join v_customers v on v.id = o.cust where o.period = 'cur' group by o.store_id, v.tier
$$;

-- Retail customers who ordered in the window, per store: by tier, new, back after 6+ months away, once only
create or replace function public.dash_customers_period(p_org uuid, p_days int)
returns table(store_id uuid, customers bigint, vip bigint, regular bigint, casual bigint, new_customers bigint,
              came_back bigint, one_order bigint, orders bigint, sales numeric, win_from date, win_to date)
language sql stable set search_path = public as $$
  with asof as (select coalesce(orders_as_of, current_date) d from orgs where id = p_org),
  w as (select o.store_id, o.customer_id, count(*) n, sum(o.sales) s, min(o.order_date) first_in
          from customer_orders o join customers c on c.id = o.customer_id, asof a
         where o.org_id = p_org and not c.is_commercial and coalesce(o.status,'') <> 'Void' and o.sales > 0
           and o.order_date > a.d - p_days and o.order_date <= a.d
         group by 1, 2),
  prev as (select w.customer_id, max(o.order_date) last_before
             from w join customer_orders o on o.customer_id = w.customer_id and o.order_date < w.first_in
              and coalesce(o.status,'') <> 'Void' and o.sales > 0
            group by 1)
  select w.store_id, count(*),
         count(*) filter (where v.lifetime_spend >= 2000),
         count(*) filter (where v.lifetime_spend >= 500 and v.lifetime_spend < 2000),
         count(*) filter (where v.lifetime_spend < 500),
         count(*) filter (where coalesce(v.first_order, w.first_in) >= w.first_in),
         count(*) filter (where p.last_before is not null and w.first_in - p.last_before > 180),
         count(*) filter (where v.order_count = 1),
         sum(w.n), round(sum(w.s), 2),
         (select d - p_days + 1 from asof), (select d from asof)
    from w join v_customers v on v.id = w.customer_id left join prev p on p.customer_id = w.customer_id
   group by w.store_id
$$;

-- One customer's services in a window ending at the latest service data loaded (orgs.services_to)
create or replace function public.customer_services_period(p_customer uuid, p_days int)
returns table(grp text, orders bigint, sales numeric, first_used date, last_used date, win_from date, win_to date)
language sql stable set search_path = public as $$
  with t as (select coalesce(g.services_to, current_date) d, g.services_from f
               from customers c join orgs g on g.id = c.org_id where c.id = p_customer)
  select s.offer_group, count(distinct l.receipt), round(sum(l.sales), 2), min(l.order_date), max(l.order_date),
         greatest((select d - p_days + 1 from t), (select f from t)), (select d from t)
    from order_lines l join services s on s.org_id = l.org_id and s.name = l.service, t
   where l.customer_id = p_customer and s.offer_group is not null and (l.sales > 0 or l.pieces > 0)
     and l.order_date > t.d - p_days and l.order_date <= t.d
   group by 1
$$;

grant execute on function public.dash_order_mix(uuid, int), public.dash_customers_period(uuid, int),
  public.customer_services_period(uuid, int) to authenticated;
revoke execute on function public.dash_order_mix(uuid, int), public.dash_customers_period(uuid, int),
  public.customer_services_period(uuid, int) from anon;
