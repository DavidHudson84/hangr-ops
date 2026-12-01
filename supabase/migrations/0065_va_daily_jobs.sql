-- 0065 (1 Dec 2026): the VA's daily jobs. Replies inbox (Twilio inbound -> sms_replies, STOP/START handled),
-- data health, customer fix-ups, opt-outs / do-not-contact, referrals and notes on new POS codes.
-- Everything the VA does goes through security definer RPCs gated by app.can_run_draw (org admin or VA).

-- ---------- replies ----------
create table if not exists sms_replies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  from_mobile text not null,
  body text,
  received_at timestamptz not null default now(),
  customer_id uuid references customers(id) on delete set null,
  store_id uuid references stores(id),
  last_send_id uuid references sms_sends(id) on delete set null,
  kind text not null default 'reply' check (kind in ('reply','stop','start')),
  status text not null default 'open' check (status in ('open','done')),
  note text,
  handled_by uuid, handled_at timestamptz,
  provider_sid text unique
);
create index if not exists sms_replies_org on sms_replies(org_id, status, received_at desc);
alter table sms_replies enable row level security;
create policy replies_read on sms_replies for select
  using (org_id = any((select app.va_org_ids())::uuid[]) or org_id = any((select app.reader_org_ids())::uuid[]));
create policy replies_admin on sms_replies for all using (is_org_admin(org_id)) with check (is_org_admin(org_id));
revoke all on sms_replies from anon;

create or replace function public.replies_list(p_org uuid, p_status text default 'open', p_limit int default 200)
returns jsonb language sql stable security definer set search_path to 'public', 'app' as $$
  select case when app.can_run_draw(p_org) or can_see_org(p_org) then (
    select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'received_at', r.received_at, 'from', r.from_mobile, 'body', r.body,
      'kind', r.kind, 'status', r.status, 'note', r.note, 'handled_at', r.handled_at, 'customer_id', r.customer_id,
      'customer', c.full_name, 'store', s.name, 'last_order', c.last_order,
      'our_text', x.body, 'our_text_at', x.sent_at, 'our_template', x.template_key,
      'dnc', exists (select 1 from do_not_contact d where d.org_id = r.org_id and d.customer_id = r.customer_id))
      order by r.received_at desc), '[]')
    from (select * from sms_replies where org_id = p_org and (p_status = 'all' or status = p_status)
           order by received_at desc limit p_limit) r
    left join customers c on c.id = r.customer_id left join stores s on s.id = coalesce(r.store_id, c.store_id)
    left join sms_sends x on x.id = r.last_send_id)
  else '[]'::jsonb end $$;

create or replace function public.reply_set(p_id uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path to 'public', 'app' as $$
declare r sms_replies;
begin
  select * into r from sms_replies where id = p_id;
  if r.id is null or not app.can_run_draw(r.org_id) then raise exception 'not allowed'; end if;
  if p_status not in ('open','done') then raise exception 'bad status'; end if;
  update sms_replies set status = p_status, note = coalesce(nullif(trim(p_note), ''), note),
    handled_by = case when p_status = 'done' then auth.uid() end, handled_at = case when p_status = 'done' then now() end
   where id = p_id;
end $$;

-- ---------- opt-outs and do-not-contact ----------
create or replace function public.va_optouts(p_org uuid)
returns jsonb language sql stable security definer set search_path to 'public', 'app' as $$
  select case when app.can_run_draw(p_org) then jsonb_build_object(
    'optouts', (select coalesce(jsonb_agg(jsonb_build_object('mobile', s.mobile, 'at', s.opted_out_at, 'reason', s.reason, 'source', s.source,
                  'customer', (select c.full_name from customers c where c.org_id = p_org and au_mobile(c.mobile) = s.mobile order by c.last_order desc nulls last limit 1))
                  order by s.opted_out_at desc), '[]') from sms_suppression s where s.org_id = p_org),
    'dnc', (select coalesce(jsonb_agg(jsonb_build_object('customer_id', d.customer_id, 'customer', c.full_name, 'store', st.name, 'reason', d.reason, 'at', d.logged_at)
                  order by d.logged_at desc), '[]')
              from do_not_contact d join customers c on c.id = d.customer_id left join stores st on st.id = c.store_id where d.org_id = p_org))
  else null end $$;

create or replace function public.va_optout_add(p_org uuid, p_mobile text, p_reason text)
returns text language plpgsql security definer set search_path to 'public', 'app' as $$
declare m text := au_mobile(p_mobile);
begin
  if not app.can_run_draw(p_org) then raise exception 'not allowed'; end if;
  if m is null then raise exception 'That doesn''t look like an Australian mobile'; end if;
  insert into sms_suppression(org_id, mobile, reason, source)
  values (p_org, m, coalesce(nullif(trim(p_reason), ''), 'Asked to stop') || ' (logged by ' || coalesce((select email from auth.users where id = auth.uid()), 'VA') || ')', 'va')
  on conflict do nothing;
  -- cancel anything still waiting to go to that number
  update sms_sends set status = 'suppressed', error = 'opted out' where org_id = p_org and mobile = m and status = 'queued';
  return m;
end $$;

create or replace function public.va_dnc_add(p_org uuid, p_customer uuid, p_reason text)
returns void language plpgsql security definer set search_path to 'public', 'app' as $$
begin
  if not app.can_run_draw(p_org) then raise exception 'not allowed'; end if;
  if not exists (select 1 from customers where id = p_customer and org_id = p_org) then raise exception 'unknown customer'; end if;
  insert into do_not_contact(org_id, customer_id, reason, logged_by)
  values (p_org, p_customer, coalesce(nullif(trim(p_reason), ''), 'Asked for no marketing'), coalesce((select email from auth.users where id = auth.uid()), 'VA'))
  on conflict do nothing;
  update sms_sends set status = 'suppressed', error = 'do not contact' where org_id = p_org and customer_id = p_customer and status = 'queued' and is_marketing;
end $$;

-- ---------- referrals: VA can look up codes, log and mark credited ----------
create or replace function public.referral_lookup(p_org uuid, p_code text)
 returns table(customer_id uuid, full_name text, store text, mobile text, last_order date, referrals integer)
 language sql stable security definer set search_path to 'public', 'app' as $$
  select c.id, c.full_name, s.name, c.mobile, c.last_order::date,
    (select count(*)::int from referrals r where r.referrer_customer_id = c.id and r.status <> 'void')
  from customers c left join stores s on s.id = c.store_id
  where c.org_id = p_org and (can_see_org(p_org) or app.can_run_draw(p_org)) and public.referral_code(c.id) = upper(trim(p_code));
$$;
create policy ref_va_ins on referrals for insert with check (org_id = any((select app.va_org_ids())::uuid[]));
create policy ref_va_upd on referrals for update using (org_id = any((select app.va_org_ids())::uuid[])) with check (org_id = any((select app.va_org_ids())::uuid[]));

-- ---------- notes on new POS codes ----------
alter table discount_types add column if not exists va_note text;
alter table discount_types add column if not exists va_note_at timestamptz;
alter table services add column if not exists va_note text;
alter table services add column if not exists va_note_at timestamptz;

create or replace function public.va_codes(p_org uuid)
returns jsonb language sql stable security definer set search_path to 'public', 'app' as $$
  select case when app.can_run_draw(p_org) then jsonb_build_object(
    'discounts', (select coalesce(jsonb_agg(jsonb_build_object('name', d.name, 'purpose', d.purpose, 'first_seen', d.first_seen, 'va_note', d.va_note,
        'uses', (select count(*) from discount_lines l where l.org_id = p_org and l.discount_name = d.name and l.start_date > current_date - 90),
        'amount', (select round(sum(l.discount), 2) from discount_lines l where l.org_id = p_org and l.discount_name = d.name and l.start_date > current_date - 90))
        order by (d.purpose is null) desc, d.first_seen desc nulls last), '[]') from discount_types d where d.org_id = p_org),
    'services', (select coalesce(jsonb_agg(jsonb_build_object('name', s.name, 'channel', s.channel, 'confirmed', s.confirmed, 'va_note', s.va_note,
        'lines', (select count(*) from order_lines l where l.org_id = p_org and l.service = s.name and l.order_date > current_date - 90),
        'sales', (select round(sum(l.sales), 2) from order_lines l where l.org_id = p_org and l.service = s.name and l.order_date > current_date - 90))
        order by s.confirmed, s.name), '[]') from services s where s.org_id = p_org))
  else null end $$;

create or replace function public.va_code_note(p_org uuid, p_kind text, p_name text, p_note text)
returns void language plpgsql security definer set search_path to 'public', 'app' as $$
begin
  if not app.can_run_draw(p_org) then raise exception 'not allowed'; end if;
  if p_kind = 'discount' then
    update discount_types set va_note = nullif(trim(p_note), ''), va_note_at = now() where org_id = p_org and name = p_name;
  elsif p_kind = 'service' then
    update services set va_note = nullif(trim(p_note), ''), va_note_at = now() where org_id = p_org and name = p_name;
  else raise exception 'bad kind'; end if;
end $$;

-- ---------- customer fix-ups ----------
create table if not exists customer_fixup_skips (
  org_id uuid not null references orgs(id) on delete cascade,
  customer_id uuid not null references customers(id) on delete cascade,
  problem text not null,
  reason text, skipped_by uuid default auth.uid(), skipped_at timestamptz not null default now(),
  primary key (customer_id, problem));
alter table customer_fixup_skips enable row level security;
create policy cfs_admin on customer_fixup_skips for all using (is_org_admin(org_id)) with check (is_org_admin(org_id));
revoke all on customer_fixup_skips from anon;

create or replace function public.customer_fixups(p_org uuid)
returns jsonb language sql stable security definer set search_path to 'public', 'app' as $$
  with active as (
    select c.* from customers c where c.org_id = p_org and not c.is_commercial and c.last_order > current_date - 365),
  probs as (
    select a.id, case when coalesce(trim(a.mobile), '') = '' then 'no_mobile' else 'bad_mobile' end problem, a.mobile shown, null::text detail
      from active a where au_mobile(a.mobile) is null
    union all
    (select distinct on (x.customer_id) x.customer_id, 'text_failed', x.mobile, x.error
      from sms_sends x join active a on a.id = x.customer_id
     where x.org_id = p_org and x.status = 'failed' and x.created_at > now() - interval '60 days'
       and coalesce(x.error, '') not like '21610%'
       and not exists (select 1 from sms_sends y where y.customer_id = x.customer_id and y.status = 'sent' and y.created_at > x.created_at)
     order by x.customer_id, x.created_at desc))
  select case when app.can_run_draw(p_org) then jsonb_build_object(
    'total', (select count(*) from probs p where not exists (select 1 from customer_fixup_skips k where k.customer_id = p.id and k.problem = p.problem)),
    'skipped', (select count(*) from customer_fixup_skips where org_id = p_org),
    'rows', (select coalesce(jsonb_agg(r order by r->>'last_order' desc), '[]') from (
        select jsonb_build_object('customer_id', c.id, 'name', c.full_name, 'store', s.name, 'last_order', c.last_order,
                 'orders_12m', (select count(*) from customer_orders o where o.customer_id = c.id and o.order_date > current_date - 365),
                 'problem', p.problem, 'shown', p.shown, 'detail', p.detail) r
          from probs p join customers c on c.id = p.id left join stores s on s.id = c.store_id
         where not exists (select 1 from customer_fixup_skips k where k.customer_id = p.id and k.problem = p.problem)
         order by c.last_order desc limit 300) q))
  else null end $$;

create or replace function public.customer_fixup_skip(p_org uuid, p_customer uuid, p_problem text, p_reason text)
returns void language plpgsql security definer set search_path to 'public', 'app' as $$
begin
  if not app.can_run_draw(p_org) then raise exception 'not allowed'; end if;
  insert into customer_fixup_skips(org_id, customer_id, problem, reason) values (p_org, p_customer, p_problem, nullif(trim(p_reason), ''))
  on conflict (customer_id, problem) do update set reason = excluded.reason, skipped_at = now(), skipped_by = auth.uid();
end $$;

-- ---------- data health ----------
create or replace function public.data_health(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'app' as $$
declare last_sun date := (current_date - extract(isodow from (now() at time zone 'Australia/Melbourne')::date)::int);
        res jsonb;
begin
  if not (app.can_run_draw(p_org) or can_see_org(p_org)) then raise exception 'not allowed'; end if;
  with wk as (select (last_sun - 7 * g)::date we from generate_series(0, 25) g),
  cover as (   -- days covered by an active lock, per kind
    select l.kind, d::date dy from data_locks l, generate_series(l.date_from, l.date_to, interval '1 day') d
     where l.org_id = p_org and l.unlocked_at is null and l.date_to >= last_sun - 7 * 26),
  feeds as (select * from (values ('sales', 'Service report (sales)'), ('orders', 'Customer Orders'), ('discounts', 'Coupons and Discounts')) f(kind, label)),
  lines as (select (o.order_date + (7 - extract(isodow from o.order_date)::int))::date we, count(*) n
              from order_lines o where o.org_id = p_org and o.order_date > last_sun - 7 * 26 group by 1),
  med as (select percentile_cont(0.5) within group (order by n) m from lines where we > last_sun - 7 * 13)
  select jsonb_build_object(
    'last_sunday', last_sun,
    'feeds', (select jsonb_agg(jsonb_build_object('kind', f.kind, 'label', f.label,
        'loaded_to', (select max(date_to) from data_locks l where l.org_id = p_org and l.kind = f.kind and l.unlocked_at is null),
        'last_upload', (select max(u.created_at) from uploads u where u.org_id = p_org and u.status = 'done'
                          and u.kind = case f.kind when 'sales' then 'services' else f.kind end),
        'missing', (select coalesce(jsonb_agg(w.we order by w.we desc), '[]') from wk w
                     where w.we >= (select min(l.date_to) from data_locks l where l.org_id = p_org and l.kind = f.kind)
                       and (select count(distinct c.dy) from cover c where c.kind = f.kind and c.dy between w.we - 6 and w.we) < 6))
        order by f.kind = 'sales' desc, f.kind = 'orders' desc) from feeds f),
    'thin_weeks', (select coalesce(jsonb_agg(jsonb_build_object('week_end', w.we, 'lines', coalesce(l.n, 0), 'normal', round((select m from med)::numeric))
                      order by w.we desc), '[]')
                    from wk w left join lines l on l.we = w.we
                   where w.we > last_sun - 7 * 26 and coalesce(l.n, 0) < 0.5 * (select m from med)),
    'failed_uploads', (select coalesce(jsonb_agg(jsonb_build_object('at', u.created_at, 'kind', u.kind, 'file', u.file_name, 'notes', left(u.notes, 300))
                          order by u.created_at desc), '[]')
                        from uploads u where u.org_id = p_org and u.status <> 'done' and u.created_at > now() - interval '14 days'
                         and not exists (select 1 from uploads v where v.org_id = p_org and v.kind = u.kind and v.status = 'done'
                                          and v.date_from = u.date_from and v.date_to = u.date_to and v.created_at > u.created_at)),
    'replies_open', (select count(*) from sms_replies where org_id = p_org and status = 'open'),
    'reviews_7d', (select count(*) from reviews_log where org_id = p_org and created_at > now() - interval '7 days'),
    'fixups', (select (public.customer_fixups(p_org)->>'total')::int),
    'draw_pending', (select count(*) from loyalty_picks where org_id = p_org and status = 'pending'
                       and month = (date_trunc('month', current_date) - interval '1 month')::date),
    'codes_open', (select count(*) from discount_types where org_id = p_org and purpose is null and va_note is null)
                + (select count(*) from services where org_id = p_org and not confirmed and va_note is null),
    'referrals_uncredited', (select count(*) from referrals where org_id = p_org and status = 'logged'))
  into res from (select 1) one;
  return res;
end $$;

grant execute on function public.replies_list(uuid, text, int), public.reply_set(uuid, text, text), public.va_optouts(uuid),
  public.va_optout_add(uuid, text, text), public.va_dnc_add(uuid, uuid, text), public.va_codes(uuid), public.va_code_note(uuid, text, text, text),
  public.customer_fixups(uuid), public.customer_fixup_skip(uuid, uuid, text, text), public.data_health(uuid) to authenticated;
