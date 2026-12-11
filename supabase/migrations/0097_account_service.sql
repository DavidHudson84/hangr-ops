-- 0097 One commercial account across Ops and SameDay (single login step 6c, 11 Dec 2026).
-- David's decisions: first use is sales next to service on Ops > Accounts (SameDay itself unchanged);
-- links are suggested by name and confirmed by an admin; several SameDay stops can share one Xero account.
-- account_links has no foreign key into sameday.*: the SameDay move truncates and reloads those tables with the
-- same ids, so links survive it.

create extension if not exists pg_trgm with schema extensions;

create table if not exists public.sameday_orgs (business_id uuid primary key, org_id uuid not null references public.orgs(id) on delete cascade);
alter table public.sameday_orgs enable row level security;
revoke all on public.sameday_orgs from anon, authenticated;
insert into public.sameday_orgs (business_id, org_id)
select b.id, 'ac49e05b-ba30-4e0e-922d-b3556025cb48'::uuid from sameday.businesses b where b.slug = 'mdc'
on conflict (business_id) do nothing;

create table if not exists public.account_links (
  kind text not null check (kind in ('stop','count')),   -- stop = SameDay delivery customer, count = linen count account
  ext_id uuid not null,
  org_id uuid not null references public.orgs(id) on delete cascade,
  ext_name text not null,
  suburb text,
  contact_id text,                                        -- Xero contact (accounts.contact_id); null = not linked
  status text not null default 'suggested' check (status in ('suggested','confirmed','none')),  -- none = no Xero account (internal, store, ended)
  score numeric,
  updated_by uuid, updated_at timestamptz not null default now(),
  primary key (kind, ext_id)
);
create index if not exists account_links_contact on public.account_links (org_id, contact_id);
alter table public.account_links enable row level security;
drop policy if exists admin_all on public.account_links;
create policy admin_all on public.account_links for all
  using (org_id = any((select app.admin_org_ids())::uuid[])) with check (org_id = any((select app.admin_org_ids())::uuid[]));
drop policy if exists viewer_read on public.account_links;
create policy viewer_read on public.account_links for select using (org_id = any((select app.reader_org_ids())::uuid[]));
grant select, update on public.account_links to authenticated;
revoke all on public.account_links from anon;

create or replace function app.acct_norm(t text) returns text language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(lower(coalesce(t,'')), '&', ' and ', 'g'),
    '\m(pty|ltd|limited|the|t/a|ta|p/l|pl|inc|co|trust|trading|as)\M', ' ', 'g'), '[^a-z0-9]+', ' ', 'g'))
$$;

-- Add any SameDay customer or count account not yet listed, with the best-matching Xero account billed in the
-- last two years. Never touches a confirmed or 'none' row; re-suggests rows still only suggested.
create or replace function public.account_links_refresh(p_org uuid) returns jsonb
language plpgsql security definer set search_path = public, app, extensions as $$
declare n_new int; n_sug int;
begin
  if not (is_platform_admin() or p_org = any(app.admin_org_ids())) then raise exception 'Admins only.'; end if;
  insert into account_links (kind, ext_id, org_id, ext_name, suburb)
  select 'stop', c.id, so.org_id, c.name, c.suburb from sameday.customers c join sameday_orgs so on so.business_id = c.business_id
   where so.org_id = p_org and c.archived_at is null
  union all
  select 'count', a.id, so.org_id, a.name, null from sameday.count_accounts a join sameday_orgs so on so.business_id = a.business_id
   where so.org_id = p_org and a.is_active
  on conflict (kind, ext_id) do update set ext_name = excluded.ext_name, suburb = excluded.suburb;
  get diagnostics n_new = row_count;
  -- Our own stores are delivery stops, not customers.
  update account_links set status = 'none', contact_id = null, updated_at = now()
   where org_id = p_org and kind = 'stop' and status = 'suggested' and updated_by is null and ext_name ~* '\mstore$';
  with cand as materialized (
    select a.contact_id, a.name, app.acct_norm(a.name) n from accounts a
     where a.org_id = p_org and exists (select 1 from fin_account_weekly f where f.org_id = p_org and f.contact_id = a.contact_id
                                          and f.week_end >= current_date - 730 and f.amount > 0)
  ), best as (
    select l.kind, l.ext_id, b.contact_id, b.sc from account_links l
    cross join lateral (
      select c.contact_id, greatest(similarity(app.acct_norm(l.ext_name), c.n),
               case when length(app.acct_norm(l.ext_name)) >= 5 and (c.n like '%' || app.acct_norm(l.ext_name) || '%' or app.acct_norm(l.ext_name) like '%' || c.n || '%') then 0.75 else 0 end) sc
      from cand c order by 2 desc limit 1) b
    where l.org_id = p_org and l.status = 'suggested' and l.score is null   -- only rows never scored: new customers
  )
  update account_links l set contact_id = case when b.sc >= 0.5 then b.contact_id end, score = round(b.sc::numeric, 2), updated_at = now()
    from best b where l.kind = b.kind and l.ext_id = b.ext_id;
  get diagnostics n_sug = row_count;
  return jsonb_build_object('rows', n_new, 'scored', n_sug);
end $$;
revoke all on function public.account_links_refresh(uuid) from public, anon;
grant execute on function public.account_links_refresh(uuid) to authenticated;

-- SameDay service per linked Xero account: visits done, problems and skips, and linen pieces counted,
-- last 4 weeks against the usual (see below), plus 26 weekly points. Admins and view-only logins.
create or replace function public.account_service(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare t date := (now() at time zone 'Australia/Melbourne')::date; r jsonb; sw numeric; cw numeric;
begin
  if not (is_platform_admin() or p_org = any(app.admin_org_ids()) or p_org = any(app.reader_org_ids())) then raise exception 'Not allowed.'; end if;
  -- "Usual" is per 4 weeks over the weeks of data there are in the 12 before the recent 4 (SameDay began Sep 2026,
  -- the linen counts Oct 2026), so a short history doesn't read as a drop.
  select greatest(1, ((t - 28) - greatest(t - 112, min(d.service_date))) / 7.0) into sw
    from sameday.run_days d join sameday_orgs so on so.business_id = d.business_id where so.org_id = p_org;
  select greatest(1, ((t - 28) - greatest(t - 112, min(e.count_date))) / 7.0) into cw
    from sameday.count_entries e join sameday_orgs so on so.business_id = e.business_id where so.org_id = p_org;
  sw := coalesce(sw, 12); cw := coalesce(cw, 12);
  with lk as (select kind, ext_id, contact_id from account_links where org_id = p_org and status = 'confirmed' and contact_id is not null),
  st as (
    select lk.contact_id, d.service_date dt, s.status from sameday.run_stops s join sameday.run_days d on d.id = s.run_day_id
    join lk on lk.kind = 'stop' and lk.ext_id = s.customer_id
    where d.service_date between t - 182 and t and s.kind = 'customer'
  ),
  ct as (
    select lk.contact_id, e.count_date dt, e.qty from sameday.count_entries e join sameday.count_items i on i.id = e.item_id
    join lk on lk.kind = 'count' and lk.ext_id = i.account_id where e.count_date between t - 182 and t
  ),
  agg as (
    select contact_id,
      count(*) filter (where status = 'done' and dt > t - 28) done4,
      count(*) filter (where status = 'done' and dt <= t - 28 and dt > t - 112) done12,
      count(*) filter (where status = 'done' and dt > t - 14) done2,
      count(*) filter (where status = 'issue' and dt > t - 28) issues4,
      count(*) filter (where status = 'skipped' and dt > t - 28) skipped4,
      max(dt) filter (where status = 'done') last_done, min(dt) first_dt
    from st group by contact_id
  ),
  wk as (
    select contact_id, jsonb_agg(jsonb_build_object('w', w, 'a', n) order by w) pts from (
      select contact_id, (date_trunc('week', dt) + interval '6 days')::date w, count(*) n from st where status = 'done' group by 1, 2) x group by 1
  ),
  cagg as (
    select contact_id, sum(qty) filter (where dt > t - 28) pcs4, sum(qty) filter (where dt <= t - 28 and dt > t - 112) pcs12 from ct group by 1
  ),
  ids as (select distinct contact_id from lk)
  select coalesce(jsonb_agg(jsonb_build_object(
      'contact_id', i.contact_id,
      'stops', (select count(*) from lk where lk.contact_id = i.contact_id and kind = 'stop'),
      'counts', (select count(*) from lk where lk.contact_id = i.contact_id and kind = 'count'),
      'done4', coalesce(a.done4, 0), 'usual4', round(coalesce(a.done12, 0) * 4 / least(sw, greatest(1, ((t - 28) - greatest(t - 112, a.first_dt)) / 7.0)), 1), 'done2', coalesce(a.done2, 0),
      'issues4', coalesce(a.issues4, 0), 'skipped4', coalesce(a.skipped4, 0), 'last_done', a.last_done,
      'pcs4', c.pcs4, 'pcs_usual4', round(c.pcs12 * 4 / cw),
      'service', case when coalesce(a.done12, 0) >= 6 and coalesce(a.done2, 0) = 0 then 'stopped'
                      when coalesce(a.done12, 0) >= 6 and a.done4 < a.done12 * 4 / least(sw, greatest(1, ((t - 28) - greatest(t - 112, a.first_dt)) / 7.0)) * 0.6 then 'down'
                      when coalesce(a.issues4, 0) >= 2 then 'problems' else 'ok' end,
      'spark', w.pts)), '[]') into r
  from ids i left join agg a using (contact_id) left join cagg c using (contact_id) left join wk w using (contact_id);
  return jsonb_build_object('today', t, 'rows', r);
end $$;
revoke all on function public.account_service(uuid) from public, anon;
grant execute on function public.account_service(uuid) to authenticated;
