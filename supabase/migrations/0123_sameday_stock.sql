-- SameDay stock register, store orders and supplier orders (16 Dec 2026).
-- Stores order consumables and retail stock from the factory in SameDay instead of WhatsApp. Josh (Annalise as
-- backup) packs and sends; the store ticks it received. Every step writes a stock move, so stock on hand is the
-- sum of moves per item and location, and a monthly stocktake records the difference. Low factory stock becomes a
-- supplier order Annalise sends by email or text to the rep, or places online and marks ordered.
-- Plan and David's decisions: AIOS plans/2026-12-16-sameday-stock-and-orders.md.
-- Counter staff and Josh use name + PIN (crew sessions); the office uses its Hangr login. Every crew action goes
-- through a SECURITY DEFINER function that checks the token; the office reads tables through RLS (is_staff).

-- ── tables ─────────────────────────────────────────────────────────────────
create table if not exists sameday.stock_locations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references sameday.businesses(id),
  code text not null, name text not null,
  kind text not null check (kind in ('factory','store')),
  sort int not null default 0, is_active boolean not null default true,
  unique (business_id, code));

create table if not exists sameday.stock_suppliers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references sameday.businesses(id),
  name text not null, rep_name text, email text, mobile text, phone text,
  order_method text not null default 'email' check (order_method in ('email','sms','online','phone')),
  online_url text, account_no text, notes text,
  is_active boolean not null default true,
  updated_at timestamptz not null default now(), updated_by text,
  unique (business_id, name));

create table if not exists sameday.stock_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references sameday.businesses(id),
  name text not null,
  category text not null default 'Consumables',
  supplier_id uuid references sameday.stock_suppliers(id),
  supplier_code text,
  pack text,                      -- what one unit is, e.g. 'Box of 500'
  unit_cost numeric(10,2),        -- ex GST, per unit
  sell_price numeric(10,2),       -- retail items only, inc GST
  order_multiple int not null default 1,
  chemical_id uuid references sameday.chemicals(id),
  notes text, sort int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), updated_by text,
  unique (business_id, name));

create table if not exists sameday.stock_levels (
  item_id uuid not null references sameday.stock_items(id) on delete cascade,
  location_id uuid not null references sameday.stock_locations(id),
  min_qty numeric not null default 0,      -- reorder / ask when at or below this
  max_qty numeric,                          -- top up to this
  primary key (item_id, location_id));

create table if not exists sameday.stock_orders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references sameday.businesses(id),
  no bigint generated always as identity,
  location_id uuid not null references sameday.stock_locations(id),
  status text not null default 'asked' check (status in ('asked','sent','received','cancelled')),
  note text,
  asked_by text, asked_crew uuid, asked_at timestamptz not null default now(),
  sent_by text, sent_at timestamptz,
  received_by text, received_at timestamptz,
  cancelled_by text, cancelled_at timestamptz,
  last_msg_at timestamptz not null default now());

create table if not exists sameday.stock_order_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references sameday.stock_orders(id) on delete cascade,
  item_id uuid references sameday.stock_items(id),
  free_text text,
  qty_asked numeric not null check (qty_asked > 0),
  qty_sent numeric check (qty_sent >= 0),
  sent_note text,
  check (item_id is not null or coalesce(free_text,'') <> ''));

create table if not exists sameday.stock_order_msgs (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references sameday.stock_orders(id) on delete cascade,
  body text not null, by_name text not null, by_crew uuid, by_user uuid,
  is_system boolean not null default false,
  created_at timestamptz not null default now());

create table if not exists sameday.stock_order_reads (
  order_id uuid not null references sameday.stock_orders(id) on delete cascade,
  reader text not null,           -- crew id or auth user id
  read_at timestamptz not null default now(),
  primary key (order_id, reader));

create table if not exists sameday.stock_pos (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references sameday.businesses(id),
  no bigint generated always as identity,
  supplier_id uuid not null references sameday.stock_suppliers(id),
  status text not null default 'draft' check (status in ('draft','ordered','part','received','cancelled')),
  method text check (method in ('email','sms','online','phone')),
  sent_to text, message text, send_error text, provider_id text,
  ordered_at timestamptz, ordered_by text, expected_on date, received_at timestamptz,
  note text, created_by text, created_at timestamptz not null default now());

create table if not exists sameday.stock_po_lines (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references sameday.stock_pos(id) on delete cascade,
  item_id uuid not null references sameday.stock_items(id),
  qty numeric not null check (qty > 0),
  qty_received numeric not null default 0,
  unit_cost numeric(10,2));

create table if not exists sameday.stock_counts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references sameday.businesses(id),
  location_id uuid not null references sameday.stock_locations(id),
  by_name text, by_crew uuid, by_user uuid,
  items int not null default 0, variance_value numeric(12,2) not null default 0,
  note text, created_at timestamptz not null default now());

create table if not exists sameday.stock_moves (
  id bigint generated always as identity primary key,
  business_id uuid not null references sameday.businesses(id),
  item_id uuid not null references sameday.stock_items(id),
  location_id uuid not null references sameday.stock_locations(id),
  qty numeric not null,
  kind text not null check (kind in ('received','sent','delivered','stocktake','adjust','used')),
  order_id uuid references sameday.stock_orders(id),
  po_id uuid references sameday.stock_pos(id),
  count_id uuid references sameday.stock_counts(id),
  note text, by_name text, by_crew uuid, by_user uuid,
  created_at timestamptz not null default now());
create index if not exists stock_moves_item_loc on sameday.stock_moves (item_id, location_id);
create index if not exists stock_orders_biz on sameday.stock_orders (business_id, status, asked_at desc);

create table if not exists sameday.stock_settings (
  business_id uuid primary key references sameday.businesses(id),
  hangr_org_id uuid,                       -- for the Hangr SMS queue
  buyer_name text, buyer_email text, buyer_phone text,
  deliver_to text, business_name text);

alter table sameday.crew add column if not exists stock_location_id uuid references sameday.stock_locations(id);
alter table sameday.crew add column if not exists stock_role text check (stock_role in ('store','packer'));

create or replace view sameday.stock_on_hand with (security_invoker = true) as
  select m.business_id, m.item_id, m.location_id, sum(m.qty) qty, max(m.created_at) last_move
    from sameday.stock_moves m group by 1,2,3;

-- ── RLS: the office reads everything and edits the lists; moves and orders change only through functions
do $$ declare t text; begin
  foreach t in array array['stock_locations','stock_suppliers','stock_items','stock_orders','stock_pos','stock_counts','stock_moves','stock_settings'] loop
    execute format('alter table sameday.%I enable row level security', t);
    execute format('drop policy if exists %I on sameday.%I', t||'_read', t);
    execute format('create policy %I on sameday.%I for select using (sameday.is_staff(business_id))', t||'_read', t);
  end loop;
  foreach t in array array['stock_suppliers','stock_items','stock_settings','stock_locations'] loop
    execute format('drop policy if exists %I on sameday.%I', t||'_ins', t);
    execute format('create policy %I on sameday.%I for insert with check (sameday.is_staff(business_id))', t||'_ins', t);
    execute format('drop policy if exists %I on sameday.%I', t||'_upd', t);
    execute format('create policy %I on sameday.%I for update using (sameday.is_staff(business_id))', t||'_upd', t);
  end loop;
end $$;
alter table sameday.stock_levels enable row level security;
alter table sameday.stock_order_lines enable row level security;
alter table sameday.stock_order_msgs enable row level security;
alter table sameday.stock_order_reads enable row level security;
alter table sameday.stock_po_lines enable row level security;
drop policy if exists stock_levels_all on sameday.stock_levels;
create policy stock_levels_all on sameday.stock_levels for all
  using (exists (select 1 from sameday.stock_items i where i.id = item_id and sameday.is_staff(i.business_id)))
  with check (exists (select 1 from sameday.stock_items i where i.id = item_id and sameday.is_staff(i.business_id)));
drop policy if exists stock_order_lines_read on sameday.stock_order_lines;
create policy stock_order_lines_read on sameday.stock_order_lines for select
  using (exists (select 1 from sameday.stock_orders o where o.id = order_id and sameday.is_staff(o.business_id)));
drop policy if exists stock_order_msgs_read on sameday.stock_order_msgs;
create policy stock_order_msgs_read on sameday.stock_order_msgs for select
  using (exists (select 1 from sameday.stock_orders o where o.id = order_id and sameday.is_staff(o.business_id)));
drop policy if exists stock_po_lines_read on sameday.stock_po_lines;
create policy stock_po_lines_read on sameday.stock_po_lines for select
  using (exists (select 1 from sameday.stock_pos p where p.id = po_id and sameday.is_staff(p.business_id)));

grant select on sameday.stock_locations, sameday.stock_suppliers, sameday.stock_items, sameday.stock_levels,
  sameday.stock_orders, sameday.stock_order_lines, sameday.stock_order_msgs, sameday.stock_pos, sameday.stock_po_lines,
  sameday.stock_counts, sameday.stock_moves, sameday.stock_settings, sameday.stock_on_hand to authenticated;
grant insert, update on sameday.stock_suppliers, sameday.stock_items, sameday.stock_settings, sameday.stock_locations to authenticated;
grant insert, update, delete on sameday.stock_levels to authenticated;

-- ── who is acting: a PIN session (token) or the office (Hangr login, token null) ──
create or replace function sameday._stock_actor(p_token text)
returns table (biz uuid, crew_id uuid, user_id uuid, name text, role text, location_id uuid)
language plpgsql security definer set search_path = 'sameday','extensions','pg_temp' as $$
declare v uuid;
begin
  if p_token is not null and p_token <> '' then
    v := sameday.crew_from_token(p_token);
    return query select c.business_id, c.id, null::uuid, c.display_name,
      coalesce(c.stock_role, 'none'), c.stock_location_id from sameday.crew c where c.id = v;
    return;
  end if;
  if not sameday.is_staff() then raise exception 'Sign in again.' using errcode = '28000'; end if;
  return query select a.business_id, null::uuid, a.user_id,
      coalesce(a.full_name, split_part((select email from auth.users u where u.id = a.user_id), '@', 1)), 'office', null::uuid
    from sameday.admins a where a.user_id = auth.uid() order by a.created_at limit 1;
end $$;

create or replace function sameday._stock_qty(p_item uuid, p_loc uuid) returns numeric
language sql stable security definer set search_path = 'sameday','pg_temp' as $$
  select coalesce(sum(qty), 0) from sameday.stock_moves where item_id = p_item and location_id = p_loc $$;

create or replace function sameday._stock_factory(p_biz uuid) returns uuid
language sql stable security definer set search_path = 'sameday','pg_temp' as $$
  select id from sameday.stock_locations where business_id = p_biz and kind = 'factory' and is_active order by sort limit 1 $$;

-- ── sign-in list for the stock screen: locations, and the people at each ──
create or replace function sameday.stock_people(p_business_slug text) returns jsonb
language sql stable security definer set search_path = 'sameday','pg_temp' as $$
  select jsonb_build_object(
    'locations', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'kind', l.kind) order by l.sort)
       from sameday.stock_locations l where l.business_id = b.id and l.is_active), '[]'),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'display_name', c.display_name,
       'has_pin', c.pin_hash is not null, 'location_id', c.stock_location_id, 'role', c.stock_role) order by c.sort_order, c.display_name)
       from sameday.crew c where c.business_id = b.id and c.is_active and c.stock_role is not null), '[]'))
  from sameday.businesses b where b.slug = p_business_slug and b.is_active $$;

-- ── everything the stock screen needs in one call ──
create or replace function sameday.stock_home(p_token text default null) returns jsonb
language plpgsql security definer set search_path = 'sameday','extensions','pg_temp' as $$
declare a record; v_fac uuid; v_reader text;
begin
  select * into a from sameday._stock_actor(p_token);
  if a.role = 'none' then raise exception 'You are not set up for stock yet. Ask the office.'; end if;
  v_fac := sameday._stock_factory(a.biz);
  v_reader := coalesce(a.crew_id, a.user_id)::text;
  return jsonb_build_object(
    'me', jsonb_build_object('name', a.name, 'role', a.role, 'location_id', a.location_id,
           'location', (select name from sameday.stock_locations where id = a.location_id)),
    'factory_id', v_fac,
    'locations', (select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'kind', l.kind) order by l.sort)
                    from sameday.stock_locations l where l.business_id = a.biz and l.is_active),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'category', i.category, 'pack', i.pack,
        'code', i.supplier_code, 'supplier', s.name, 'chemical_id', i.chemical_id,
        'on_hand', coalesce((select jsonb_object_agg(h.location_id, h.qty) from sameday.stock_on_hand h where h.item_id = i.id), '{}'),
        'min', coalesce((select jsonb_object_agg(v.location_id, v.min_qty) from sameday.stock_levels v where v.item_id = i.id), '{}'))
        order by i.category, i.sort, i.name)
      from sameday.stock_items i left join sameday.stock_suppliers s on s.id = i.supplier_id
     where i.business_id = a.biz and i.is_active), '[]'),
    'orders', coalesce((select jsonb_agg(x order by (x->>'sort_at') desc) from (
        select jsonb_build_object('id', o.id, 'no', o.no, 'status', o.status, 'location_id', o.location_id,
          'location', l.name, 'asked_by', o.asked_by, 'asked_at', o.asked_at, 'sent_at', o.sent_at, 'received_at', o.received_at,
          'sent_by', o.sent_by, 'note', o.note, 'sort_at', greatest(o.asked_at, o.last_msg_at),
          'lines', (select count(*) from sameday.stock_order_lines ol where ol.order_id = o.id),
          'summary', (select string_agg(coalesce(i.name, ol.free_text) || ' x' || trim(to_char(ol.qty_asked, 'FM999990.##')), ', ')
                        from sameday.stock_order_lines ol left join sameday.stock_items i on i.id = ol.item_id where ol.order_id = o.id),
          'unread', exists (select 1 from sameday.stock_order_msgs m where m.order_id = o.id and not m.is_system
                              and coalesce(m.by_crew, m.by_user)::text is distinct from v_reader
                              and m.created_at > coalesce((select r.read_at from sameday.stock_order_reads r where r.order_id = o.id and r.reader = v_reader), '-infinity'))) x
          from sameday.stock_orders o join sameday.stock_locations l on l.id = o.location_id
         where o.business_id = a.biz
           and (a.role in ('packer','office') or o.location_id = a.location_id)
           and (o.status in ('asked','sent') or greatest(o.asked_at, o.last_msg_at, coalesce(o.received_at, o.asked_at)) > now() - interval '45 days')) s), '[]'),
    'pos', case when a.role in ('packer','office') then coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'no', p.no, 'status', p.status,
        'supplier', s.name, 'ordered_at', p.ordered_at, 'expected_on', p.expected_on,
        'lines', (select jsonb_agg(jsonb_build_object('item_id', pl.item_id, 'name', i.name, 'qty', pl.qty, 'qty_received', pl.qty_received) order by i.name)
                    from sameday.stock_po_lines pl join sameday.stock_items i on i.id = pl.item_id where pl.po_id = p.id)) order by p.ordered_at)
      from sameday.stock_pos p join sameday.stock_suppliers s on s.id = p.supplier_id
     where p.business_id = a.biz and p.status in ('ordered','part')), '[]') else '[]'::jsonb end);
end $$;

-- ── store orders ──
create or replace function sameday.stock_order_create(p_token text, p_location uuid, p_lines jsonb, p_note text default null)
returns uuid language plpgsql security definer set search_path = 'sameday','extensions','pg_temp' as $$
declare a record; v_loc uuid := p_location; v_id uuid; l jsonb; n int := 0;
begin
  select * into a from sameday._stock_actor(p_token);
  if a.role = 'store' then v_loc := a.location_id; end if;
  if a.role = 'none' then raise exception 'You are not set up for stock yet. Ask the office.'; end if;
  if not exists (select 1 from sameday.stock_locations where id = v_loc and business_id = a.biz and kind = 'store')
    then raise exception 'Pick which store the order is for.'; end if;
  insert into sameday.stock_orders (business_id, location_id, note, asked_by, asked_crew)
    values (a.biz, v_loc, nullif(trim(p_note), ''), a.name, a.crew_id) returning id into v_id;
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]')) loop
    if coalesce((l->>'qty')::numeric, 0) <= 0 then continue; end if;
    if (l->>'item_id') is not null and not exists (select 1 from sameday.stock_items where id = (l->>'item_id')::uuid and business_id = a.biz)
      then raise exception 'Unknown item.'; end if;
    insert into sameday.stock_order_lines (order_id, item_id, free_text, qty_asked)
      values (v_id, (l->>'item_id')::uuid, nullif(trim(l->>'text'), ''), (l->>'qty')::numeric);
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Add at least one item.'; end if;
  if nullif(trim(p_note), '') is not null then
    insert into sameday.stock_order_msgs (order_id, body, by_name, by_crew, by_user) values (v_id, trim(p_note), a.name, a.crew_id, a.user_id);
  end if;
  return v_id;
end $$;

create or replace function sameday.stock_order_get(p_token text, p_order uuid) returns jsonb
language plpgsql security definer set search_path = 'sameday','extensions','pg_temp' as $$
declare a record; o sameday.stock_orders; v_fac uuid;
begin
  select * into a from sameday._stock_actor(p_token);
  select * into o from sameday.stock_orders where id = p_order and business_id = a.biz;
  if o.id is null or (a.role = 'store' and o.location_id is distinct from a.location_id) then raise exception 'Order not found.'; end if;
  v_fac := sameday._stock_factory(a.biz);
  insert into sameday.stock_order_reads (order_id, reader, read_at) values (o.id, coalesce(a.crew_id, a.user_id)::text, now())
    on conflict (order_id, reader) do update set read_at = now();
  return jsonb_build_object('id', o.id, 'no', o.no, 'status', o.status, 'location_id', o.location_id,
    'location', (select name from sameday.stock_locations where id = o.location_id),
    'asked_by', o.asked_by, 'asked_at', o.asked_at, 'sent_by', o.sent_by, 'sent_at', o.sent_at,
    'received_by', o.received_by, 'received_at', o.received_at, 'cancelled_by', o.cancelled_by,
    'lines', coalesce((select jsonb_agg(jsonb_build_object('id', ol.id, 'item_id', ol.item_id, 'name', coalesce(i.name, ol.free_text),
        'pack', i.pack, 'free', ol.item_id is null, 'qty_asked', ol.qty_asked, 'qty_sent', ol.qty_sent, 'sent_note', ol.sent_note,
        'factory_qty', case when ol.item_id is not null then sameday._stock_qty(ol.item_id, v_fac) end) order by i.category, coalesce(i.name, ol.free_text))
      from sameday.stock_order_lines ol left join sameday.stock_items i on i.id = ol.item_id where ol.order_id = o.id), '[]'),
    'msgs', coalesce((select jsonb_agg(jsonb_build_object('body', m.body, 'by', m.by_name, 'at', m.created_at, 'system', m.is_system,
        'mine', coalesce(m.by_crew, m.by_user) = coalesce(a.crew_id, a.user_id)) order by m.created_at)
      from sameday.stock_order_msgs m where m.order_id = o.id), '[]'));
end $$;

create or replace function sameday.stock_order_msg(p_token text, p_order uuid, p_body text) returns void
language plpgsql security definer set search_path = 'sameday','extensions','pg_temp' as $$
declare a record; o sameday.stock_orders;
begin
  select * into a from sameday._stock_actor(p_token);
  select * into o from sameday.stock_orders where id = p_order and business_id = a.biz;
  if o.id is null or (a.role = 'store' and o.location_id is distinct from a.location_id) or a.role = 'none' then raise exception 'Order not found.'; end if;
  if coalesce(trim(p_body), '') = '' then return; end if;
  insert into sameday.stock_order_msgs (order_id, body, by_name, by_crew, by_user) values (o.id, left(trim(p_body), 2000), a.name, a.crew_id, a.user_id);
  update sameday.stock_orders set last_msg_at = now() where id = o.id;
  insert into sameday.stock_order_reads (order_id, reader) values (o.id, coalesce(a.crew_id, a.user_id)::text)
    on conflict (order_id, reader) do update set read_at = now();
end $$;

-- Josh packs: records what actually went (may be less than asked), takes it off the factory's stock
create or replace function sameday.stock_order_send(p_token text, p_order uuid, p_lines jsonb, p_note text default null) returns void
language plpgsql security definer set search_path = 'sameday','extensions','pg_temp' as $$
declare a record; o sameday.stock_orders; l record; v_q numeric; v_n text; v_fac uuid; short text := '';
begin
  select * into a from sameday._stock_actor(p_token);
  if a.role not in ('packer','office') then raise exception 'Only the factory can send orders.'; end if;
  select * into o from sameday.stock_orders where id = p_order and business_id = a.biz for update;
  if o.id is null then raise exception 'Order not found.'; end if;
  if o.status <> 'asked' then raise exception 'This order has already been %.', o.status; end if;
  v_fac := sameday._stock_factory(a.biz);
  for l in select * from sameday.stock_order_lines where order_id = o.id loop
    v_q := null; v_n := null;
    select (x->>'qty_sent')::numeric, nullif(trim(x->>'note'), '') into v_q, v_n
      from jsonb_array_elements(coalesce(p_lines, '[]')) x where (x->>'line_id')::uuid = l.id;
    v_q := coalesce(v_q, l.qty_asked);
    if v_q < 0 then raise exception 'A quantity can''t be negative.'; end if;
    update sameday.stock_order_lines set qty_sent = v_q, sent_note = v_n where id = l.id;
    if l.item_id is not null and v_q > 0 then
      insert into sameday.stock_moves (business_id, item_id, location_id, qty, kind, order_id, by_name, by_crew, by_user)
        values (a.biz, l.item_id, v_fac, -v_q, 'sent', o.id, a.name, a.crew_id, a.user_id);
    end if;
    if v_q < l.qty_asked then
      short := short || case when short = '' then '' else '; ' end ||
        coalesce((select name from sameday.stock_items where id = l.item_id), l.free_text) || ': sent ' ||
        trim(to_char(v_q, 'FM999990.##')) || ' of ' || trim(to_char(l.qty_asked, 'FM999990.##')) || coalesce(' (' || v_n || ')', '');
    end if;
  end loop;
  update sameday.stock_orders set status = 'sent', sent_by = a.name, sent_at = now(), last_msg_at = now() where id = o.id;
  insert into sameday.stock_order_msgs (order_id, body, by_name, by_crew, by_user, is_system)
    values (o.id, 'Sent by ' || a.name || case when short <> '' then '. Short: ' || short else ', everything asked for.' end, a.name, a.crew_id, a.user_id, true);
  if nullif(trim(p_note), '') is not null then
    insert into sameday.stock_order_msgs (order_id, body, by_name, by_crew, by_user) values (o.id, trim(p_note), a.name, a.crew_id, a.user_id);
  end if;
end $$;

-- the store ticks it in: adds what was sent to the store's stock
create or replace function sameday.stock_order_receive(p_token text, p_order uuid) returns void
language plpgsql security definer set search_path = 'sameday','extensions','pg_temp' as $$
declare a record; o sameday.stock_orders;
begin
  select * into a from sameday._stock_actor(p_token);
  select * into o from sameday.stock_orders where id = p_order and business_id = a.biz for update;
  if o.id is null or (a.role = 'store' and o.location_id is distinct from a.location_id) or a.role = 'none' then raise exception 'Order not found.'; end if;
  if o.status <> 'sent' then raise exception 'This order isn''t on its way yet.'; end if;
  insert into sameday.stock_moves (business_id, item_id, location_id, qty, kind, order_id, by_name, by_crew, by_user)
    select a.biz, ol.item_id, o.location_id, ol.qty_sent, 'delivered', o.id, a.name, a.crew_id, a.user_id
      from sameday.stock_order_lines ol where ol.order_id = o.id and ol.item_id is not null and coalesce(ol.qty_sent, 0) > 0;
  update sameday.stock_orders set status = 'received', received_by = a.name, received_at = now(), last_msg_at = now() where id = o.id;
  insert into sameday.stock_order_msgs (order_id, body, by_name, by_crew, by_user, is_system)
    values (o.id, 'Received by ' || a.name || '.', a.name, a.crew_id, a.user_id, true);
end $$;

create or replace function sameday.stock_order_cancel(p_token text, p_order uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = 'sameday','extensions','pg_temp' as $$
declare a record; o sameday.stock_orders;
begin
  select * into a from sameday._stock_actor(p_token);
  select * into o from sameday.stock_orders where id = p_order and business_id = a.biz for update;
  if o.id is null or (a.role = 'store' and o.location_id is distinct from a.location_id) or a.role = 'none' then raise exception 'Order not found.'; end if;
  if o.status <> 'asked' then raise exception 'Only an order that hasn''t been sent can be cancelled.'; end if;
  update sameday.stock_orders set status = 'cancelled', cancelled_by = a.name, cancelled_at = now(), last_msg_at = now() where id = o.id;
  insert into sameday.stock_order_msgs (order_id, body, by_name, by_crew, by_user, is_system)
    values (o.id, 'Cancelled by ' || a.name || coalesce(': ' || nullif(trim(p_reason), ''), '.'), a.name, a.crew_id, a.user_id, true);
end $$;

-- ── stocktake: counted figures replace what the system expected; the difference is recorded ──
create or replace function sameday.stock_count_save(p_token text, p_location uuid, p_lines jsonb, p_note text default null)
returns jsonb language plpgsql security definer set search_path = 'sameday','extensions','pg_temp' as $$
declare a record; v_loc uuid := p_location; v_id uuid; l jsonb; v_item uuid; v_have numeric; v_cnt numeric; n int := 0; val numeric := 0; diffs int := 0;
begin
  select * into a from sameday._stock_actor(p_token);
  if a.role = 'store' then v_loc := a.location_id; end if;
  if a.role = 'none' then raise exception 'You are not set up for stock yet. Ask the office.'; end if;
  if a.role = 'packer' and v_loc is null then v_loc := sameday._stock_factory(a.biz); end if;
  if not exists (select 1 from sameday.stock_locations where id = v_loc and business_id = a.biz) then raise exception 'Pick a location.'; end if;
  insert into sameday.stock_counts (business_id, location_id, by_name, by_crew, by_user, note)
    values (a.biz, v_loc, a.name, a.crew_id, a.user_id, nullif(trim(p_note), '')) returning id into v_id;
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]')) loop
    v_item := (l->>'item_id')::uuid; v_cnt := (l->>'counted')::numeric;
    if v_cnt is null then continue; end if;
    if v_cnt < 0 then raise exception 'A count can''t be negative.'; end if;
    if not exists (select 1 from sameday.stock_items where id = v_item and business_id = a.biz) then raise exception 'Unknown item.'; end if;
    v_have := sameday._stock_qty(v_item, v_loc); n := n + 1;
    if v_cnt <> v_have then
      insert into sameday.stock_moves (business_id, item_id, location_id, qty, kind, count_id, by_name, by_crew, by_user)
        values (a.biz, v_item, v_loc, v_cnt - v_have, 'stocktake', v_id, a.name, a.crew_id, a.user_id);
      val := val + (v_cnt - v_have) * coalesce((select unit_cost from sameday.stock_items where id = v_item), 0);
      diffs := diffs + 1;
    end if;
  end loop;
  if n = 0 then delete from sameday.stock_counts where id = v_id; raise exception 'Nothing was counted.'; end if;
  update sameday.stock_counts set items = n, variance_value = val where id = v_id;
  return jsonb_build_object('id', v_id, 'items', n, 'differences', diffs, 'variance_value', val);
end $$;

-- ── a supplier delivery arrives at the factory (against an order, or not) ──
create or replace function sameday.stock_delivery_in(p_token text, p_po uuid, p_lines jsonb, p_note text default null) returns void
language plpgsql security definer set search_path = 'sameday','extensions','pg_temp' as $$
declare a record; v_fac uuid; l jsonb; v_item uuid; v_q numeric; p sameday.stock_pos;
begin
  select * into a from sameday._stock_actor(p_token);
  if a.role not in ('packer','office') then raise exception 'Only the factory books in deliveries.'; end if;
  v_fac := sameday._stock_factory(a.biz);
  if p_po is not null then
    select * into p from sameday.stock_pos where id = p_po and business_id = a.biz for update;
    if p.id is null then raise exception 'Supplier order not found.'; end if;
  end if;
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]')) loop
    v_item := (l->>'item_id')::uuid; v_q := (l->>'qty')::numeric;
    if coalesce(v_q, 0) <= 0 then continue; end if;
    if not exists (select 1 from sameday.stock_items where id = v_item and business_id = a.biz) then raise exception 'Unknown item.'; end if;
    insert into sameday.stock_moves (business_id, item_id, location_id, qty, kind, po_id, note, by_name, by_crew, by_user)
      values (a.biz, v_item, v_fac, v_q, 'received', p.id, nullif(trim(p_note), ''), a.name, a.crew_id, a.user_id);
    if p.id is not null then
      update sameday.stock_po_lines set qty_received = qty_received + v_q where po_id = p.id and item_id = v_item;
    end if;
  end loop;
  if p.id is not null then
    update sameday.stock_pos set status = case when exists (select 1 from sameday.stock_po_lines where po_id = p.id and qty_received < qty) then 'part' else 'received' end,
      received_at = now() where id = p.id;
  end if;
end $$;

-- ── supplier orders (office): draft from the reorder list, then send by email or text, or mark ordered online ──
create or replace function sameday.stock_po_save(p_po uuid, p_supplier uuid, p_lines jsonb, p_note text default null, p_expected date default null)
returns uuid language plpgsql security definer set search_path = 'sameday','extensions','pg_temp' as $$
declare a record; v_id uuid := p_po; l jsonb;
begin
  select * into a from sameday._stock_actor(null);
  if v_id is null then
    if not exists (select 1 from sameday.stock_suppliers where id = p_supplier and business_id = a.biz) then raise exception 'Pick a supplier.'; end if;
    insert into sameday.stock_pos (business_id, supplier_id, note, expected_on, created_by) values (a.biz, p_supplier, p_note, p_expected, a.name) returning id into v_id;
  else
    if not exists (select 1 from sameday.stock_pos where id = v_id and business_id = a.biz and status = 'draft') then raise exception 'Only a draft order can be changed.'; end if;
    update sameday.stock_pos set note = p_note, expected_on = p_expected where id = v_id;
    delete from sameday.stock_po_lines where po_id = v_id;
  end if;
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]')) loop
    if coalesce((l->>'qty')::numeric, 0) <= 0 then continue; end if;
    insert into sameday.stock_po_lines (po_id, item_id, qty, unit_cost)
      select v_id, i.id, (l->>'qty')::numeric, i.unit_cost from sameday.stock_items i where i.id = (l->>'item_id')::uuid and i.business_id = a.biz;
  end loop;
  return v_id;
end $$;

-- the order wording, the same for email and text
create or replace function sameday._stock_po_text(p_po uuid) returns text
language sql stable security definer set search_path = 'sameday','pg_temp' as $$
  select coalesce(st.business_name, b.name) || ' order PO-' || p.no ||
    coalesce(' (account ' || s.account_no || ')', '') || E'\n\n' ||
    (select string_agg(trim(to_char(pl.qty, 'FM999990.##')) || ' x ' || i.name ||
        coalesce(' [' || i.supplier_code || ']', '') || coalesce(' (' || i.pack || ')', ''), E'\n' order by i.name)
       from sameday.stock_po_lines pl join sameday.stock_items i on i.id = pl.item_id where pl.po_id = p.id) ||
    coalesce(E'\n\n' || p.note, '') ||
    coalesce(E'\n\nDeliver to: ' || st.deliver_to, '') ||
    E'\n\nPlease confirm and let us know the delivery date. Questions to ' || coalesce(st.buyer_name, 'the office') ||
    coalesce(' on ' || st.buyer_phone, '') || coalesce(' or ' || st.buyer_email, '') || '.'
  from sameday.stock_pos p join sameday.stock_suppliers s on s.id = p.supplier_id
  join sameday.businesses b on b.id = p.business_id left join sameday.stock_settings st on st.business_id = p.business_id
  where p.id = p_po $$;

-- marks it ordered; queues the text, or hands the Edge Function what to email
create or replace function sameday.stock_po_send(p_po uuid, p_method text) returns jsonb
language plpgsql security definer set search_path = 'sameday','extensions','pg_temp' as $$
declare a record; p sameday.stock_pos; s sameday.stock_suppliers; st sameday.stock_settings; v_txt text; v_mob text;
begin
  select * into a from sameday._stock_actor(null);
  select * into p from sameday.stock_pos where id = p_po and business_id = a.biz for update;
  if p.id is null then raise exception 'Supplier order not found.'; end if;
  if p.status <> 'draft' then raise exception 'This order has already been sent.'; end if;
  if not exists (select 1 from sameday.stock_po_lines where po_id = p.id) then raise exception 'Add at least one item.'; end if;
  select * into s from sameday.stock_suppliers where id = p.supplier_id;
  select * into st from sameday.stock_settings where business_id = a.biz;
  v_txt := sameday._stock_po_text(p.id);
  if p_method = 'email' then
    if coalesce(s.email, '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'No email address for %. Add it under Suppliers.', s.name; end if;
    update sameday.stock_pos set status = 'ordered', method = 'email', sent_to = s.email, message = v_txt, ordered_at = now(), ordered_by = a.name where id = p.id;
    return jsonb_build_object('email', jsonb_build_object('po', p.id, 'to', s.email, 'cc', st.buyer_email, 'reply_to', st.buyer_email,
      'from_name', coalesce(st.business_name, 'Master Dry Cleaners'),
      'subject', 'Order PO-' || p.no || ' from ' || coalesce(st.business_name, 'Master Dry Cleaners'),
      'greeting', 'Hi ' || coalesce(nullif(split_part(s.rep_name, ' ', 1), ''), s.name) || ',', 'body', v_txt));
  elsif p_method = 'sms' then
    v_mob := public.au_mobile(s.mobile);
    if v_mob is null then raise exception 'No mobile number for %. Add it under Suppliers.', s.name; end if;
    if st.hangr_org_id is null then raise exception 'Texting isn''t set up for stock orders.'; end if;
    insert into public.sms_sends (org_id, category, template_key, mobile, body, is_marketing, status, scheduled_for)
      values (st.hangr_org_id, 'service', 'stock_po', v_mob, v_txt, false, 'queued', now());
    update sameday.stock_pos set status = 'ordered', method = 'sms', sent_to = v_mob, message = v_txt, ordered_at = now(), ordered_by = a.name where id = p.id;
    return jsonb_build_object('sms', v_mob);
  elsif p_method in ('online','phone') then
    update sameday.stock_pos set status = 'ordered', method = p_method, sent_to = case when p_method = 'online' then s.online_url else coalesce(s.phone, s.mobile) end,
      message = v_txt, ordered_at = now(), ordered_by = a.name where id = p.id;
    return jsonb_build_object(p_method, true);
  end if;
  raise exception 'Choose email, text, online or phone.';
end $$;

-- the Edge Function reports back how the email went (service role only)
create or replace function sameday.stock_po_email_done(p_po uuid, p_ok boolean, p_provider text, p_error text) returns void
language sql security definer set search_path = 'sameday','pg_temp' as $$
  update sameday.stock_pos set provider_id = p_provider, send_error = case when p_ok then null else p_error end,
    status = case when p_ok then status else 'draft' end, ordered_at = case when p_ok then ordered_at end
  where id = p_po $$;

create or replace function sameday.stock_po_cancel(p_po uuid) returns void
language plpgsql security definer set search_path = 'sameday','extensions','pg_temp' as $$
declare a record;
begin
  select * into a from sameday._stock_actor(null);
  update sameday.stock_pos set status = 'cancelled' where id = p_po and business_id = a.biz and status in ('draft','ordered','part');
end $$;

-- office: who does stock, and where
create or replace function sameday.stock_set_person(p_crew uuid, p_location uuid, p_role text) returns void
language plpgsql security definer set search_path = 'sameday','extensions','pg_temp' as $$
declare a record;
begin
  select * into a from sameday._stock_actor(null);
  if p_role is not null and p_role not in ('store','packer') then raise exception 'Bad role.'; end if;
  update sameday.crew set stock_location_id = p_location, stock_role = p_role, updated_at = now()
   where id = p_crew and business_id = a.biz;
end $$;

-- the plant cleaning checklist only lists plant staff, not store counter staff
create or replace function sameday.crew_picker(p_business_slug text)
returns table(id uuid, display_name text, has_pin boolean) language sql stable security definer
set search_path = 'sameday','extensions','pg_temp' as $$
  select c.id, c.display_name, c.pin_hash is not null
    from sameday.crew c join sameday.businesses b on b.id = c.business_id
   where b.slug = p_business_slug and b.is_active and c.is_active and c.stock_role is distinct from 'store'
   order by c.sort_order, c.display_name;
$$;

revoke all on function sameday._stock_actor(text), sameday._stock_qty(uuid,uuid), sameday._stock_factory(uuid),
  sameday._stock_po_text(uuid), sameday.stock_po_email_done(uuid,boolean,text,text) from public, anon, authenticated;
grant execute on function sameday.stock_po_email_done(uuid,boolean,text,text) to service_role;
grant execute on function sameday.stock_people(text), sameday.stock_home(text), sameday.stock_order_create(text,uuid,jsonb,text),
  sameday.stock_order_get(text,uuid), sameday.stock_order_msg(text,uuid,text), sameday.stock_order_send(text,uuid,jsonb,text),
  sameday.stock_order_receive(text,uuid), sameday.stock_order_cancel(text,uuid,text), sameday.stock_count_save(text,uuid,jsonb,text),
  sameday.stock_delivery_in(text,uuid,jsonb,text) to anon, authenticated;
grant execute on function sameday.stock_po_save(uuid,uuid,jsonb,text,date), sameday.stock_po_send(uuid,text),
  sameday.stock_po_cancel(uuid), sameday.stock_set_person(uuid,uuid,text) to authenticated;
