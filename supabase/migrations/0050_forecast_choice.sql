-- 0050: pick the forecast method per series. Default is last year x trend; series listed here use the last 4 weeks instead
-- (chosen 30 Nov 2026 from the 52-week backtest: dry cleaning 16.7% -> 9.8% miss, Butler 22.6% -> 13.5%, South Kingsville 41.1% -> 28.9%).
create table if not exists public.forecast_choice (
  org_id uuid not null references orgs(id) on delete cascade,
  series text not null,             -- store code or stream (shirts, dry_cleaning, wash_fold)
  method text not null check (method in ('ly_x_trend', 'last_4_weeks')),
  note text, updated_at timestamptz not null default now(),
  primary key (org_id, series));
alter table public.forecast_choice enable row level security;
drop policy if exists reader_read on public.forecast_choice;
create policy reader_read on public.forecast_choice for select to authenticated using (is_org_reader(org_id));
drop policy if exists admin_write on public.forecast_choice;
create policy admin_write on public.forecast_choice for all to authenticated using (is_org_admin(org_id)) with check (is_org_admin(org_id));

insert into forecast_choice (org_id, series, method, note)
select o.id, x.s, 'last_4_weeks', 'backtest 30 Nov 2026' from orgs o, (values ('dry_cleaning'), ('butler'), ('sth_kingsville')) x(s)
where o.slug = 'master' on conflict do nothing;

create or replace function app.stream_forecast(p_org uuid, p_week_end date)
 returns table(stream text, pieces numeric, sales numeric, basis text)
 language sql stable as $function$
  with h as (
    select w.week_end, s.section stream, sum(w.pieces) pcs, sum(w.sales_gross) / app.gst_div() sales
    from v_sales_week w join services s on s.org_id = p_org and s.name = w.service
    join stores st on st.id = w.store_id and st.org_id = p_org and st.active
    where s.section in ('shirts','dry_cleaning','wash_fold') group by 1,2),
  last as (select max(week_end) d from h),
  tr as (select h.stream,
           sum(pcs) filter (where week_end > l.d - 84) / nullif(sum(pcs) filter (where week_end > l.d - 448 and week_end <= l.d - 364), 0) t,
           sum(pcs) filter (where week_end > l.d - 84) / 12.0 avg12,
           sum(pcs) filter (where week_end > l.d - 28) / 4.0 avg4,
           sum(sales) filter (where week_end > l.d - 84) / nullif(sum(pcs) filter (where week_end > l.d - 84), 0) ppp
         from h, last l group by 1),
  ly as (select stream, percentile_cont(0.5) within group (order by pcs) pcs from h where week_end between p_week_end - 378 and p_week_end - 350 group by 1),
  xw as (select v.stream, sum(v.amount) / 12.0 a from v_work_value_week v
         where v.org_id = p_org and v.week_end > (date_trunc('week', current_date)::date - 1) - 84 and v.week_end <= date_trunc('week', current_date)::date - 1 group by 1),
  f as (select tr.*, ly.pcs ly_pcs, xw.a xa,
          coalesce((select method from forecast_choice c where c.org_id = p_org and c.series = tr.stream), 'ly_x_trend') m
        from tr left join ly using (stream) left join xw using (stream)),
  g as (select f.*, case when m = 'last_4_weeks' then avg4 else coalesce(ly_pcs * least(greatest(coalesce(t, 1), 0.7), 1.3), avg12) end p from f)
  select stream, round(p), round(p * ppp + coalesce(xa, 0)),
         case when m = 'last_4_weeks' then 'average of the last 4 weeks loaded'
              when ly_pcs is not null then 'same week last year x ' || round(coalesce(t, 1)::numeric, 2) else 'last 12 weeks loaded' end
  from g
$function$;

-- roster_plan stores: same choice, by store code
do $$ declare d text; e text := 'coalesce(ly.s * least(greatest(coalesce(t.t, 1), 0.7), 1.3), t.avg12)'; begin
  d := pg_get_functiondef('public.roster_plan(uuid,date,text)'::regprocedure);
  if position('avg4' in d) > 0 then return; end if;
  d := replace(d, 'sum(s) filter (where week_end > d - 84) / 12.0 avg12 from sl, slast group by 1)',
                  'sum(s) filter (where week_end > d - 84) / 12.0 avg12, sum(s) filter (where week_end > d - 28) / 4.0 avg4 from sl, slast group by 1)');
  d := replace(d, e, '(case when fcm.method = ''last_4_weeks'' then t.avg4 else ' || e || ' end)');
  d := replace(d, 'select st.name, st.code,', 'select st.name, st.code, coalesce(fcm.method, ''ly_x_trend'') fc_method,');
  d := replace(d, 'left join st_tr t on t.store_id = st.id', 'left join st_tr t on t.store_id = st.id left join forecast_choice fcm on fcm.org_id = p_org and fcm.series = st.code');
  if position('fcm.method = ''last_4_weeks''' in d) = 0 or position('avg4 from sl' in d) = 0 then raise exception 'roster_plan text not as expected'; end if;
  execute d;
end $$;
