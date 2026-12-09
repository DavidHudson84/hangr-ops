-- 0074 (9 Dec 2026): the plant is now rostered in Employment Hero, so the roster plan shows each plant stream's
-- rostered hours for the week (streams[].rostered, overhead[].rostered) next to the hours needed.
-- Section follows the shift's EH location; a person with override_all (e.g. Keith, all delivery) or a shift on a
-- generic location uses that person's override/home location, the same rules as v_labour_daily.
CREATE OR REPLACE FUNCTION public.roster_plan(p_org uuid, p_week date, p_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app'
AS $function$
declare we date := p_week + 6; lastw date; res jsonb;
begin
  if p_key is not null then perform app.check_upload(p_org, p_key);
  elsif not (is_org_reader(p_org) or is_platform_admin()) then raise exception 'admins only'; end if;
  lastw := (date_trunc('week', current_date)::date - 1);  -- last complete week (Sunday)
  with tg as (select key, value from roster_targets where org_id = p_org),
  fc as (select * from app.stream_forecast(p_org, we)),
  fl as (select * from app.stream_forecast(p_org, lastw)),
  lab as (select week_end, case when section in ('dc_production','pressing') then 'dry_cleaning' else section end st,
                 sum(hours) h, sum(cost) c
          from v_labour_week where org_id = p_org and store_id is null and week_end between lastw - 21 and lastw group by 1,2),
  l4 as (select st, sum(h) / 4 h4, sum(c) / nullif(sum(h), 0) cph, sum(c) / 4 c4,
                sum(h) filter (where week_end = lastw) hl, sum(c) filter (where week_end = lastw) cl from lab group by 1),
  -- plant roster from Employment Hero for the chosen week, by stream
  pros as (select case when coalesce(ol.section, l.section) in ('dc_production','pressing') then 'dry_cleaning' else coalesce(ol.section, l.section) end st,
                  sum(r.hours) h, count(*) n, count(*) filter (where not r.published) unpub
           from labour_roster r
           join labour_locations l on l.org_id = r.org_id and l.eh_location_id = r.eh_location_id
           left join labour_staff s on s.org_id = r.org_id and s.eh_employee_id = r.eh_employee_id
           left join labour_locations ol on ol.org_id = r.org_id
             and ol.eh_location_id = case when s.override_all then s.override_location_id when l.generic then s.home_location_id end
           where r.org_id = p_org and r.work_date between p_week and we and coalesce(ol.store_id, l.store_id) is null
           group by 1),
  streams as (
    select f.stream, f.pieces, f.sales, f.basis, l4.h4, l4.hl, l4.cph,
      round(f.pieces / nullif((select value from tg where key = 'pph_normal_' || f.stream), 0), 1) need_normal,
      round(f.pieces / nullif((select value from tg where key = 'pph_target_' || f.stream), 0), 1) need_target,
      (select value from tg where key = 'pph_normal_' || f.stream) pph_normal, (select value from tg where key = 'pph_target_' || f.stream) pph_target,
      fl.pieces last_pieces, round(fl.pieces / nullif((select value from tg where key = 'pph_normal_' || f.stream), 0), 1) last_need_normal,
      round(pr.h, 1) rostered, pr.unpub rostered_unpublished
    from fc f left join l4 on l4.st = f.stream left join fl on fl.stream = f.stream left join pros pr on pr.st = f.stream),
  overhead as (select l4.st, round(l4.h4, 1) h4, round(l4.hl, 1) hl, round(l4.cph, 2) cph, round(pr.h, 1) rostered
               from l4 left join pros pr on pr.st = l4.st where l4.st in ('plant_shared','delivery','admin','restoration')),
  -- stores
  sl as (select coalesce(s0.labour_parent_id, w.store_id) store_id, w.week_end, sum(w.sales_gross) / app.gst_div() s from v_sales_week w join stores s0 on s0.id = w.store_id join services sv on sv.org_id = p_org and sv.name = w.service and sv.channel = 'retail' and not sv.labour_exclude group by 1,2),
  slast as (select max(week_end) d from sl),
  st_tr as (select store_id, sum(s) filter (where week_end > d - 84) / nullif(sum(s) filter (where week_end > d - 448 and week_end <= d - 364), 0) t,
                   sum(s) filter (where week_end > d - 84) / 12.0 avg12, sum(s) filter (where week_end > d - 28) / 4.0 avg4 from sl, slast group by 1),
  st_ly as (select store_id, avg(s) s from sl where week_end between we - 371 and we - 357 group by 1),
  slab as (select store_id, sum(hours) / 4 h4, sum(cost - coalesce(salaried_cost, 0)) / nullif(sum(hours) filter (where coalesce(salaried_cost,0) = 0), 0) cph_raw,
                  sum(salaried_cost) / 4 sal4, sum(cost) / 4 c4
           from v_labour_week where org_id = p_org and store_id is not null and section <> 'alterations' and week_end between lastw - 21 and lastw group by 1),
  sclock as (select s.store_id, sum(s.hours) h, sum(s.cost) c from v_labour_shift s
             where s.org_id = p_org and s.store_id is not null and s.section <> 'alterations' and s.work_date between lastw - 27 and lastw and s.cost is not null group by 1),
  sros as (select l.store_id, sum(r.hours) h from labour_roster r join labour_locations l on l.org_id = r.org_id and l.eh_location_id = r.eh_location_id
           where r.org_id = p_org and r.work_date between p_week and we group by 1),
  stores_out as (
    select st.name, st.code, coalesce(fcm.method, 'ly_x_trend') fc_method,
      round((case when fcm.method = 'last_4_weeks' then t.avg4 else coalesce(ly.s * least(greatest(coalesce(t.t, 1), 0.7), 1.3), t.avg12) end)) sales_fc,
      round(sc.h / 4, 1) h4, round(coalesce(sl4.sal4, 0)) salaried, round(sc.c / nullif(sc.h, 0), 2) cph,
      round(r.h, 1) rostered,
      round(greatest(0, ((case when fcm.method = 'last_4_weeks' then t.avg4 else coalesce(ly.s * least(greatest(coalesce(t.t, 1), 0.7), 1.3), t.avg12) end) * (select value from tg where key = 'store_wage_pct') / 100
             - coalesce(sl4.sal4, 0)) / nullif(sc.c / nullif(sc.h, 0), 0)), 1) affordable
    from stores st left join st_tr t on t.store_id = st.id left join forecast_choice fcm on fcm.org_id = p_org and fcm.series = st.code left join st_ly ly on ly.store_id = st.id
    left join slab sl4 on sl4.store_id = st.id left join sclock sc on sc.store_id = st.id left join sros r on r.store_id = st.id
    where st.org_id = p_org and st.active and sl4.store_id is not null),
  dow as (select extract(isodow from work_date)::int d, sum(hours) / 8 h from v_labour_daily
          where org_id = p_org and store_id is null and section in ('shirts','pressing','dc_production','wash_fold','plant_shared')
            and work_date between lastw - 55 and lastw group by 1),
  intake as (select extract(isodow from o.order_date)::int d, sum(o.sales) s from customer_orders o
             where o.org_id = p_org and o.order_date > (select orders_as_of from orgs where id = p_org) - 84 group by 1)
  select jsonb_build_object(
    'week_start', p_week, 'week_end', we, 'last_week_end', lastw,
    'sales_loaded_to', (select max(week_end) from v_sales_week),
    'streams', (select jsonb_agg(to_jsonb(s) order by s.stream) from streams s),
    'overhead', (select jsonb_agg(to_jsonb(o)) from overhead o),
    'plant_rostered', (select round(sum(h), 1) from pros where st not in ('restoration', 'dr_drapes', 'exclude')),
    'stores', (select jsonb_agg(to_jsonb(x) order by x.name) from stores_out x),
    'weekday_hours', (select jsonb_object_agg(d, round(h, 1)) from dow),
    'weekday_intake', (select jsonb_object_agg(d, round(s / (select sum(s) from intake) * 100, 1)) from intake),
    'targets', (select jsonb_object_agg(key, value) from tg)) into res;
  return res;
end $function$;
