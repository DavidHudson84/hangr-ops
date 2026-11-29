-- 0049: forecast accuracy log. Each week, five ways of predicting next week's retail sales (ex GST, per store and total)
-- and plant pieces (shirts, dry cleaning, wash & fold), each using only weeks before the one predicted.
-- Once a week's actual is loaded it's filled in, so accuracy builds up week by week. Forecasts are never overwritten.
create table if not exists public.forecast_log (
  org_id uuid not null references orgs(id) on delete cascade,
  series text not null,          -- store code, 'retail_total', 'pcs_shirts', 'pcs_dry_cleaning', 'pcs_wash_fold'
  week_end date not null,
  method text not null,          -- last_week, last_4_weeks, same_week_ly, ly_x_trend, blend
  forecast numeric,
  actual numeric,
  source text not null default 'live',  -- 'backtest' = worked out afterwards from history, 'live' = recorded before the week happened
  made_at timestamptz not null default now(),
  primary key (org_id, series, week_end, method));
alter table public.forecast_log enable row level security;
drop policy if exists reader_read on public.forecast_log;
create policy reader_read on public.forecast_log for select to authenticated using (is_org_reader(org_id));

create or replace function app.forecast_refresh(p_org uuid, p_source text default 'live', p_from date default null)
returns integer language plpgsql security definer set search_path = public, app as $$
declare n int;
begin
  with base0 as (
    select coalesce(p.code, st.code) series, w.week_end, sum(w.sales_gross) / app.gst_div() v
    from v_sales_week w join stores st on st.id = w.store_id left join stores p on p.id = st.labour_parent_id
    join services sv on sv.org_id = w.org_id and sv.name = w.service and sv.channel = 'retail' and not sv.labour_exclude
    where w.org_id = p_org and st.active group by 1, 2
    union all
    select 'pcs_' || s.section, w.week_end, sum(w.pieces) from v_sales_week w
    join services s on s.org_id = w.org_id and s.name = w.service join stores st on st.id = w.store_id and st.active
    where w.org_id = p_org and s.section in ('shirts','dry_cleaning','wash_fold') group by 1, 2),
  base as (select * from base0 union all
           select 'retail_total', week_end, sum(v) from base0 where series not like 'pcs\_%' group by 2),
  lastw as (select max(week_end) d from base),
  targets as (select s.series, g::date week_end from (select distinct series from base) s,
              generate_series(coalesce(p_from, (select d from lastw) - 357), (select d from lastw) + 7, interval '7 days') g),
  calc as (
    select t.series, t.week_end,
      (select v from base b where b.series = t.series and b.week_end = t.week_end) actual,
      (select v from base b where b.series = t.series and b.week_end = t.week_end - 7) lw,
      (select case when count(*) = 4 then avg(v) end from base b where b.series = t.series and b.week_end between t.week_end - 28 and t.week_end - 7) l4,
      (select case when count(*) >= 3 then percentile_cont(0.5) within group (order by v) end from base b
        where b.series = t.series and b.week_end between t.week_end - 378 and t.week_end - 350) ly,
      (select case when count(*) >= 6 then sum(b.v) / nullif(sum(y.v), 0) end from base b
        join base y on y.series = b.series and y.week_end = b.week_end - 364
        where b.series = t.series and b.week_end between t.week_end - 84 and t.week_end - 7) tr
    from targets t),
  m as (
    select series, week_end, actual, 'last_week' method, lw f from calc
    union all select series, week_end, actual, 'last_4_weeks', l4 from calc
    union all select series, week_end, actual, 'same_week_ly', ly from calc
    union all select series, week_end, actual, 'ly_x_trend', ly * least(greatest(coalesce(tr, 1), 0.7), 1.3) from calc
    union all select series, week_end, actual, 'blend', coalesce((ly * least(greatest(coalesce(tr, 1), 0.7), 1.3) + l4) / 2, l4) from calc)
  insert into forecast_log (org_id, series, week_end, method, forecast, actual, source)
  select p_org, series, week_end, method, round(f::numeric, 2), round(actual::numeric, 2), p_source from m where f is not null
  on conflict (org_id, series, week_end, method) do update set actual = excluded.actual
    where forecast_log.actual is distinct from excluded.actual;
  get diagnostics n = row_count;
  return n;
end $$;

-- accuracy summary for the screen: average miss (%), share of weeks within 10%, and bias
create or replace function public.forecast_accuracy(p_org uuid, p_weeks int default 52)
returns table (series text, method text, weeks int, avg_miss_pct numeric, within_10_pct numeric, bias_pct numeric, live_weeks int)
language sql stable security definer set search_path = public, app as $$
  select f.series, f.method, count(*)::int,
    round(avg(abs(f.forecast - f.actual) / nullif(f.actual, 0)) * 100, 1),
    round(avg(case when abs(f.forecast - f.actual) <= 0.1 * f.actual then 1 else 0 end) * 100, 0),
    round((sum(f.forecast) / nullif(sum(f.actual), 0) - 1) * 100, 1),
    count(*) filter (where f.source = 'live')::int
  from forecast_log f
  where f.org_id = p_org and f.actual is not null and f.actual > 0
    and f.week_end > (select max(week_end) from forecast_log where org_id = p_org and actual is not null) - 7 * p_weeks
    and (is_org_reader(p_org) or is_platform_admin())
  group by 1, 2 $$;
grant execute on function public.forecast_accuracy(uuid, int) to authenticated;

select cron.schedule('forecast-accuracy-daily', '30 20 * * *', $$select app.forecast_refresh(id) from orgs$$);
-- backfilled once with: select app.forecast_refresh(<mdc org>, 'backtest', '2025-11-30');
