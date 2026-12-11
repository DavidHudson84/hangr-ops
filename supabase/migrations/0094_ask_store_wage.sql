-- 0094 Ask Hangr: store counter wage % worked out exactly as Labour > Stores does (11 Dec 2026).
-- Labour: the store's own labour less the Alterations section (Seddon's repairers, on the Repairs tab).
-- Sales: retail-channel services, less services marked labour_exclude (shoe repairs), for the store plus
-- any store whose labour_parent_id points at it (Route with Albert Park), divided by 1.1 for ex GST.
-- SECURITY INVOKER: labour rows are admin/view-only, so co-ordinators get nothing here (they use store_labour_totals).
create or replace function public.ask_store_wage(p_org uuid, p_from date, p_to date, p_period text default 'total') returns jsonb
language sql stable security invoker set search_path = public as $$
  with lab as (
    select w.store_id, w.week_end, sum(w.cost) cost, sum(w.hours) hours, sum(w.salaried_cost) salaried, bool_or(w.estimated) est
      from v_labour_week w
     where w.org_id = p_org and w.week_end between p_from and p_to and w.store_id is not null and w.section <> 'alterations'
     group by 1, 2
  ), sal as (
    select coalesce(st.labour_parent_id, st.id) store_id, v.week_end, sum(v.sales_gross) / 1.1 sales, sum(v.orders) orders
      from v_sales_week v join stores st on st.id = v.store_id
      join services sv on sv.org_id = v.org_id and sv.name = v.service
     where v.org_id = p_org and v.week_end between p_from and p_to and sv.channel = 'retail' and not coalesce(sv.labour_exclude, false)
     group by 1, 2
  ), j as (
    select case p_period when 'week' then l.week_end::text when 'month' then to_char(l.week_end, 'YYYY-MM') else 'total' end period,
           st.name store, sum(l.cost) cost, sum(l.hours) hours, sum(l.salaried) salaried, bool_or(l.est) est,
           sum(s.sales) sales, sum(s.orders) orders, count(s.sales) weeks_with_sales, count(*) weeks
      from lab l join stores st on st.id = l.store_id left join sal s on s.store_id = l.store_id and s.week_end = l.week_end
     group by 1, 2
  )
  select jsonb_build_object(
    'note', 'Counter wage % as on Labour > Stores: store labour (wages + super, no WorkCover, repairers excluded) against retail sales ex GST excluding shoe repairs. Route''s sales count with Albert Park. Target 25%.',
    'latest_sales_week', (select max(week_end) from v_sales_week where org_id = p_org),
    'rows', coalesce(jsonb_agg(jsonb_build_object('period', period, 'store', store, 'labour', round(cost, 2), 'hours', round(hours, 1),
      'salaried', round(salaried, 2), 'sales_ex_gst', round(sales, 2), 'wage_pct', case when sales > 0 then round(100 * cost / sales, 1) end,
      'orders', orders, 'weeks', weeks, 'weeks_with_sales', weeks_with_sales, 'estimated', est) order by period, store), '[]'))
  from j;
$$;
revoke all on function public.ask_store_wage(uuid, date, date, text) from public, anon;
grant execute on function public.ask_store_wage(uuid, date, date, text) to authenticated;
