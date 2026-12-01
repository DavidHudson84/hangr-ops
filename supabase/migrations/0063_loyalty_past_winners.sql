-- 0063: past winners. Anyone who won the $200 draw or the free order in the last 12 months
-- (confirmed in Hangr Ops, or on the one-off list of earlier winners the VA uploads) can't win again.
create table if not exists loyalty_past_winners (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  month date not null,                       -- first of the month they won
  kind text not null check (kind in ('draw','free_order')),
  store_id uuid references stores(id),
  name text,
  mobile text,
  customer_id uuid references customers(id) on delete set null,
  uploaded_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists loyalty_past_winners_org on loyalty_past_winners(org_id, month);
alter table loyalty_past_winners enable row level security;
create policy lpw_read on loyalty_past_winners for select
  using (org_id = any((select app.va_org_ids())::uuid[]) or org_id = any((select app.reader_org_ids())::uuid[]));
revoke insert, update, delete on loyalty_past_winners from anon, authenticated;

create or replace function app.norm_mobile(m text) returns text language sql immutable as $$
  select case when d ~ '^61[0-9]{9}$' then '0' || substr(d, 3)
              when d ~ '^4[0-9]{8}$' then '0' || d
              else nullif(d, '') end
    from (select regexp_replace(coalesce(m, ''), '[^0-9]', '', 'g') d) x $$;

-- winners in the 12 months before p_month (either prize, any store)
create or replace function app.recent_winners(p_org uuid, p_month date) returns uuid[]
language sql stable security definer set search_path to 'public', 'app' as $$
  select coalesce(array_agg(distinct cid), '{}') from (
    select customer_id cid from loyalty_picks
     where org_id = p_org and status = 'confirmed' and customer_id is not null
       and month >= (p_month - interval '12 months')::date and month < p_month
    union all
    select customer_id from loyalty_past_winners
     where org_id = p_org and customer_id is not null
       and month >= (p_month - interval '12 months')::date and month < p_month) x $$;

create or replace function app.pick_winner(p_org uuid, p_month date, p_kind text, p_store uuid, p_excluded uuid[], OUT winner uuid, OUT eligible integer)
 returns record language plpgsql stable security definer set search_path to 'public' as $function$
declare ex uuid[] := coalesce(p_excluded, '{}') || app.recent_winners(p_org, p_month);
begin
  if p_kind = 'draw' then
    with pool as (
      select co.customer_id from customer_orders co join customers c on c.id = co.customer_id and not c.is_commercial
       where co.store_id = p_store and co.order_date >= p_month and co.order_date < (p_month + interval '1 month')
       group by co.customer_id having count(distinct co.order_date) >= 2)
    select count(*)::int, (select customer_id from pool where customer_id <> all(ex) order by random() limit 1)
      into eligible, winner from pool;
  else
    with ranked as (
      select c.id, c.lifetime_spend, count(*) over () n, row_number() over (order by c.lifetime_spend desc) rn
        from customers c where c.store_id = p_store and not c.is_commercial and c.lifetime_spend > 0),
    pool as (select id from ranked where rn <= greatest(1, floor(n * 0.10))
               and exists (select 1 from customer_orders co where co.customer_id = ranked.id
                            and co.order_date >= p_month and co.order_date < (p_month + interval '1 month')))
    select count(*)::int, (select id from pool where id <> all(ex) order by random() limit 1)
      into eligible, winner from pool;
  end if;
end $function$;

-- one-off load of earlier winners. p_rows: [{month:'YYYY-MM-01', store:'Seddon', prize:'draw'|'free_order', name, mobile}]
-- Re-loading replaces the earlier list. Any pending pick that is now a recent winner is redrawn.
create or replace function public.loyalty_past_winners_load(p_org uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path to 'public', 'app' as $$
declare r jsonb; mob text; sid uuid; cid uuid; n int := 0; matched int := 0; unmatched jsonb := '[]'; redrawn jsonb := '[]'; p record; w record;
begin
  if not app.can_run_draw(p_org) then raise exception 'not allowed'; end if;
  delete from loyalty_past_winners where org_id = p_org;
  for r in select * from jsonb_array_elements(p_rows) loop
    mob := app.norm_mobile(r->>'mobile');
    select id into sid from stores where org_id = p_org and lower(name) = lower(trim(r->>'store'));
    cid := null;
    if mob is not null then
      select id into cid from customers where org_id = p_org and app.norm_mobile(mobile) = mob
       order by (store_id = sid) desc nulls last, last_order desc nulls last limit 1;
    end if;
    if cid is null and coalesce(r->>'name', '') <> '' then
      select id into cid from customers where org_id = p_org and lower(full_name) = lower(trim(r->>'name'))
       order by (store_id = sid) desc nulls last, last_order desc nulls last limit 1;
    end if;
    insert into loyalty_past_winners(org_id, month, kind, store_id, name, mobile, customer_id)
    values (p_org, date_trunc('month', (r->>'month')::date)::date,
            case when r->>'prize' ilike '%free%' then 'free_order' else 'draw' end, sid, r->>'name', mob, cid);
    n := n + 1;
    if cid is null then unmatched := unmatched || jsonb_build_object('name', r->>'name', 'mobile', r->>'mobile', 'store', r->>'store');
    else matched := matched + 1; end if;
  end loop;
  for p in select lp.* from loyalty_picks lp where lp.org_id = p_org and lp.status = 'pending' and lp.customer_id is not null
            and lp.customer_id = any(app.recent_winners(p_org, lp.month)) loop
    select * into w from app.pick_winner(p.org_id, p.month, p.kind, p.store_id, p.excluded || p.customer_id);
    update loyalty_picks set customer_id = w.winner, redraws = redraws + 1, excluded = excluded || p.customer_id where id = p.id;
    redrawn := redrawn || jsonb_build_object('store', (select name from stores where id = p.store_id), 'kind', p.kind, 'month', p.month);
  end loop;
  return jsonb_build_object('loaded', n, 'matched', matched, 'unmatched', unmatched, 'redrawn', redrawn);
end $$;
grant execute on function public.loyalty_past_winners_load(uuid, jsonb) to authenticated;
