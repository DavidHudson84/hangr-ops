-- 0091 Ask Hangr (single login step 6, first joining idea; AIOS plans/2026-12-11-hangr-platform.md).
-- A page in Ops where a login asks a question in plain English and Claude answers from that
-- login's own figures. David's rules (11 Dec 2026):
--   * same access as their screens: admins and view-only see the org, store co-ordinators
--     their own store(s), VA logins don't get it;
--   * customer and account names yes, mobiles, emails and addresses never;
--   * each person sees their own questions, admins see everyone's;
--   * US$20 a month per business, then it pauses until the 1st (David can raise it).
-- Every ask_* data function is SECURITY INVOKER: it runs as the asking login, so the existing
-- read policies decide what it sees, exactly as on the screens. None of them returns a contact
-- column. The ops-ask Edge Function writes the log with the service role.

create table if not exists public.ask_settings (
  org_id uuid primary key references public.orgs(id) on delete cascade,
  monthly_cap_usd numeric not null default 20,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.ask_settings enable row level security;
revoke all on public.ask_settings from anon, authenticated;

create table if not exists public.ask_log (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  user_id uuid not null,
  user_name text,
  role text,
  question text not null,
  answer text,
  lookups jsonb not null default '[]',
  model text,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost_usd numeric not null default 0,
  status text not null default 'answered',   -- answered | failed | capped
  created_at timestamptz not null default now()
);
create index if not exists ask_log_org_created on public.ask_log (org_id, created_at desc);
create index if not exists ask_log_user_created on public.ask_log (user_id, created_at desc);
alter table public.ask_log enable row level security;
revoke all on public.ask_log from anon;
revoke insert, update, delete on public.ask_log from authenticated;
grant select on public.ask_log to authenticated;
drop policy if exists ask_log_own on public.ask_log;
create policy ask_log_own on public.ask_log for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists ask_log_admin on public.ask_log;
create policy ask_log_admin on public.ask_log for select to authenticated
  using (org_id = any ((select app.admin_org_ids())::uuid[]));

-- Spend this Melbourne calendar month for one business.
create or replace function app.ask_spent(p_org uuid) returns numeric
language sql stable security definer set search_path = public, app as $$
  select coalesce(sum(cost_usd), 0) from ask_log
  where org_id = p_org
    and created_at >= (date_trunc('month', now() at time zone 'Australia/Melbourne') at time zone 'Australia/Melbourne');
$$;

-- Who is asking: role, stores, name, spend and cap. Null role = not allowed.
create or replace function public.ask_me(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare v_role text; v_stores jsonb; v_name text; v_cap numeric; v_on boolean;
begin
  if is_platform_admin() or is_org_admin(p_org) then v_role := 'admin';
  elsif is_org_reader(p_org) then v_role := 'viewer';
  elsif app.mfa_ok() and exists (select 1 from memberships where user_id = auth.uid() and org_id = p_org and role = 'store_manager') then v_role := 'store_manager';
  end if;
  if v_role is null then return jsonb_build_object('role', null); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'code', s.code, 'name', s.name, 'channel', s.channel) order by s.sort, s.name), '[]')
    into v_stores
    from stores s
   where s.org_id = p_org and s.active
     and (v_role <> 'store_manager' or s.id in (select store_id from memberships where user_id = auth.uid() and org_id = p_org and role = 'store_manager'));
  select coalesce(m.full_name, u.email) into v_name
    from auth.users u left join memberships m on m.user_id = u.id and m.org_id = p_org
   where u.id = auth.uid() limit 1;
  select monthly_cap_usd, enabled into v_cap, v_on from ask_settings where org_id = p_org;
  return jsonb_build_object(
    'role', v_role, 'name', v_name, 'stores', v_stores,
    'org_name', (select name from orgs where id = p_org),
    'cap_usd', coalesce(v_cap, 20), 'enabled', coalesce(v_on, true),
    'spent_usd', round(app.ask_spent(p_org), 2),
    'today', (now() at time zone 'Australia/Melbourne')::date);
end $$;
revoke all on function public.ask_me(uuid) from public, anon;
grant execute on function public.ask_me(uuid) to authenticated;

-- David (platform owner) changes the monthly cap or turns it off.
create or replace function public.ask_set(p_org uuid, p_cap numeric, p_enabled boolean default true) returns jsonb
language plpgsql security definer set search_path = public, app as $$
begin
  if not is_platform_admin() then raise exception 'Only the platform owner can change the Ask Hangr limit'; end if;
  insert into ask_settings (org_id, monthly_cap_usd, enabled, updated_at) values (p_org, greatest(p_cap, 0), p_enabled, now())
  on conflict (org_id) do update set monthly_cap_usd = excluded.monthly_cap_usd, enabled = excluded.enabled, updated_at = now();
  return public.ask_me(p_org);
end $$;
revoke all on function public.ask_set(uuid, numeric, boolean) from public, anon;
grant execute on function public.ask_set(uuid, numeric, boolean) to authenticated;

-- ---------- data the assistant can look up (SECURITY INVOKER: the login's own read policies apply) ----------

-- Sales by week, month or total, split by store, service, section or channel. GST inclusive, as on the screens.
create or replace function public.ask_sales(p_org uuid, p_from date, p_to date, p_period text default 'week',
  p_by text default 'store', p_store text default null, p_service text default null) returns jsonb
language sql stable security invoker set search_path = public as $$
  with s as (
    select v.*, st.code store_code, st.name store_name
      from v_sales_week v join stores st on st.id = v.store_id
     where v.org_id = p_org and v.week_end between p_from and p_to
       and (p_store is null or st.code ilike p_store or st.name ilike '%' || p_store || '%')
       and (p_service is null or v.service ilike '%' || p_service || '%')
  ), g as (
    select case p_period when 'month' then to_char(week_end, 'YYYY-MM') when 'total' then 'total' else week_end::text end period,
           case p_by when 'store' then store_name when 'service' then service when 'section' then coalesce(section, '(none)')
                     when 'channel' then channel else 'all' end grp,
           sum(sales_gross) sales, sum(discounts) discounts, sum(orders) orders, sum(pieces) pieces,
           min(week_end) first_week, max(week_end) last_week, count(distinct week_end) weeks
      from s group by 1, 2
  )
  select jsonb_build_object(
    'note', 'Sales GST inclusive from the POS Sales Incoming / service report, by week ending Sunday. Divide by 1.1 for ex GST.',
    'latest_week_loaded', (select max(week_end) from v_sales_week where org_id = p_org),
    'rows', coalesce(jsonb_agg(jsonb_build_object('period', period, 'group', grp, 'sales', round(sales, 2),
      'discounts', round(discounts, 2), 'orders', orders, 'pieces', pieces, 'weeks', weeks) order by period, sales desc), '[]'))
  from (select * from g order by period, sales desc limit 400) x;
$$;

-- Labour hours and cost by week, month or total and section/store (admins and view-only; others see nothing).
create or replace function public.ask_labour(p_org uuid, p_from date, p_to date, p_period text default 'week',
  p_by text default 'section') returns jsonb
language sql stable security invoker set search_path = public as $$
  with l as (
    select w.*, st.name store_name from v_labour_week w left join stores st on st.id = w.store_id
     where w.org_id = p_org and w.week_end between p_from and p_to
  ), g as (
    select case p_period when 'month' then to_char(week_end, 'YYYY-MM') when 'total' then 'total' else week_end::text end period,
           case p_by when 'store' then coalesce(store_name, '(plant / no store)') when 'none' then 'all' else section end grp,
           sum(hours) hours, sum(cost) cost, bool_or(estimated) estimated
      from l group by 1, 2
  )
  select jsonb_build_object(
    'note', 'Labour = wages + super from Employment Hero (no WorkCover). Hours from clocked shifts plus salaried staff spread over weekdays. Estimated = pay run not finalised.',
    'rows', coalesce(jsonb_agg(jsonb_build_object('period', period, 'group', grp, 'hours', round(hours, 1), 'cost', round(cost, 2), 'estimated', estimated) order by period, cost desc), '[]'))
  from (select * from g order by period, cost desc limit 400) x;
$$;

-- Find customers by name, or the top customers of a store. Never mobiles, emails or addresses.
create or replace function public.ask_customers(p_org uuid, p_name text default null, p_store text default null,
  p_order text default 'spend_12m', p_limit int default 10) returns jsonb
language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'note', 'Spend GST inclusive. Contact details are never shown here.',
    'rows', coalesce(jsonb_agg(r), '[]'))
  from (
    select jsonb_build_object('name', c.full_name, 'store', st.name, 'commercial', c.is_commercial, 'account', c.account_ref,
             'first_order', c.first_order, 'last_order', c.last_order, 'days_since', c.days_since, 'orders', c.order_count,
             'orders_12m', c.orders_12m, 'spend_12m', round(c.spend_12m, 2), 'lifetime_spend', round(c.lifetime_spend, 2),
             'tier', c.tier) r
      from v_customers c join stores st on st.id = c.store_id
     where c.org_id = p_org
       and (p_name is null or c.full_name ilike '%' || p_name || '%' or c.account_ref ilike '%' || p_name || '%')
       and (p_store is null or st.code ilike p_store or st.name ilike '%' || p_store || '%')
     order by case p_order when 'lifetime' then c.lifetime_spend when 'orders_12m' then c.orders_12m
                           when 'recent' then -coalesce(c.days_since, 99999) else c.spend_12m end desc nulls last
     limit least(greatest(coalesce(p_limit, 10), 1), 50)
  ) x;
$$;

-- Weekly notes the stores wrote on their screens.
create or replace function public.ask_notes(p_org uuid, p_from date, p_to date, p_store text default null) returns jsonb
language sql stable security invoker set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('week_end', c.week_end, 'store', st.name, 'by', c.author_name, 'note', left(c.body, 1500))
           order by c.week_end desc), '[]')
    from commentary c join stores st on st.id = c.store_id
   where c.org_id = p_org and c.week_end between p_from and p_to
     and (p_store is null or st.code ilike p_store or st.name ilike '%' || p_store || '%');
$$;

revoke all on function public.ask_sales(uuid, date, date, text, text, text, text) from public, anon;
revoke all on function public.ask_labour(uuid, date, date, text, text) from public, anon;
revoke all on function public.ask_customers(uuid, text, text, text, int) from public, anon;
revoke all on function public.ask_notes(uuid, date, date, text) from public, anon;
grant execute on function public.ask_sales(uuid, date, date, text, text, text, text) to authenticated;
grant execute on function public.ask_labour(uuid, date, date, text, text) to authenticated;
grant execute on function public.ask_customers(uuid, text, text, text, int) to authenticated;
grant execute on function public.ask_notes(uuid, date, date, text) to authenticated;

insert into public.ask_settings (org_id) select id from public.orgs on conflict do nothing;
