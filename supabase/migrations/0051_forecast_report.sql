-- 0051: forecast accuracy for the Monday labour email (loader key) and screens: for each series, the method in use,
-- the latest checked week's forecast against actual, and the last 52 weeks' accuracy of that method.
create or replace function public.forecast_report(p_org uuid, p_key text default null)
returns jsonb language plpgsql stable security definer set search_path = public, app as $$
declare res jsonb; lastw date;
begin
  if p_key is not null then perform app.check_upload(p_org, p_key);
  elsif not (is_org_reader(p_org) or is_platform_admin()) then raise exception 'admins only'; end if;
  select max(week_end) into lastw from forecast_log where org_id = p_org and actual is not null;
  with used as (
    select f.series, coalesce(c.method, 'ly_x_trend') method from (select distinct series from forecast_log where org_id = p_org) f
    left join forecast_choice c on c.org_id = p_org and c.series = replace(f.series, 'pcs_', '')),
  acc as (
    select u.series, u.method, count(*) weeks, count(*) filter (where f.source = 'live') live_weeks,
      round(avg(abs(f.forecast - f.actual) / f.actual) * 100, 1) avg_miss_pct,
      round(avg(case when abs(f.forecast - f.actual) <= 0.1 * f.actual then 1 else 0 end) * 100) within_10_pct,
      round((sum(f.forecast) / nullif(sum(f.actual), 0) - 1) * 100, 1) bias_pct
    from used u join forecast_log f on f.org_id = p_org and f.series = u.series and f.method = u.method
    where f.actual > 0 and f.week_end > lastw - 364 group by 1, 2),
  lw as (select u.series, f.forecast, f.actual, f.source from used u join forecast_log f on f.org_id = p_org and f.series = u.series and f.method = u.method and f.week_end = lastw),
  nx as (select u.series, f.forecast, f.week_end from used u join forecast_log f on f.org_id = p_org and f.series = u.series and f.method = u.method and f.week_end = lastw + 7)
  select jsonb_build_object('last_week_end', lastw, 'rows', jsonb_agg(jsonb_build_object(
      'series', a.series, 'name', coalesce(st.name, a.series), 'method', a.method, 'weeks', a.weeks, 'live_weeks', a.live_weeks,
      'avg_miss_pct', a.avg_miss_pct, 'within_10_pct', a.within_10_pct, 'bias_pct', a.bias_pct,
      'last_forecast', lw.forecast, 'last_actual', lw.actual, 'last_source', lw.source, 'next_forecast', nx.forecast)))
  into res
  from acc a left join lw using (series) left join nx using (series)
  left join stores st on st.org_id = p_org and st.code = a.series;
  return res;
end $$;
grant execute on function public.forecast_report(uuid, text) to anon, authenticated;
