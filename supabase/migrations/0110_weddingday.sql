-- Hangr WeddingDay (16 Dec 2026). Plan: AIOS plans/2026-12-16-hangr-weddingday.md
-- Wedding gowns from counter book-in to collection: pre-inspection report, stages ticked with name and time,
-- post-inspection and certificate, a board, the customer's own page, online drop-off booking, editable prices.
-- Schema `wd` is closed to the browser. Everything goes through public.wd_* functions, which work out who is
-- asking through training.who: a SameDay PIN session (counter and plant staff on the shared tablet) or a Hangr
-- login with its authenticator code. Photos and signatures live in the private bucket `weddingday` and are
-- shown through signed links from the `weddingday` Edge Function. Multi-business: everything is keyed by org.

create schema if not exists wd;
grant usage on schema wd to service_role;

create table if not exists wd.settings (
  org_id uuid primary key references public.orgs(id) on delete cascade,
  pin_business text not null default 'mdc',          -- SameDay business whose PINs open WeddingDay
  prefix text not null default 'WD',
  next_no int not null default 1,
  terms text,                                         -- shown to the customer at book-in (DRAFT until approved)
  terms_approved boolean not null default false,
  booking_open boolean not null default false,        -- online drop-off booking form
  booking_stores uuid[] not null default '{}',
  show_prices boolean not null default false,         -- "from" prices on the booking form
  public_url text not null default 'https://weddingday.hangr.au/',
  reply_to text,
  business_name text,                                  -- name on messages and the customer page (default: org name)
  phone text,
  updated_at timestamptz not null default now()
);

create table if not exists wd.services (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  name text not null,
  description text,
  price numeric(10,2),                                -- inc GST; null = not set yet
  is_extra boolean not null default false,            -- extras add to a service's price
  includes_box boolean not null default false,
  days int,                                           -- days to complete, sets the due date
  active boolean not null default true,
  sort int not null default 100,
  updated_at timestamptz not null default now()
);

create table if not exists wd.gowns (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  no text not null,
  store_id uuid references public.stores(id),
  stage text not null default 'booked',
  customer_id uuid references public.customers(id) on delete set null,
  cust_name text not null,
  mobile text,
  email text,
  address text,
  wedding_date date,
  docket text,                                        -- POS docket number
  service_id uuid references wd.services(id),
  service_name text,
  includes_box boolean not null default false,
  extras jsonb not null default '[]',                 -- [{id,name,price}]
  quoted numeric(10,2),
  agreed_price numeric(10,2),
  price_note text,                                    -- why the agreed price is under the quote
  deposit numeric(10,2),
  deposit_note text,
  due_date date,
  fulfil text not null default 'pickup' check (fulfil in ('pickup','delivery')),
  delivery_address text,
  designer text, colour text, fabric text, description text,
  pieces jsonb not null default '{}',                 -- {"gown":1,"veil":1,...,"other_text":"..."}
  pieces_total int not null default 0,
  marks jsonb not null default '[]',                  -- [{n,side,x,y,type,note}]
  special text,                                       -- damage / special requests / other
  ack_name text, ack_at timestamptz,
  condition jsonb,                                    -- post-inspection grades
  post_notes text,
  collected_by text,
  hold_reason text,
  cancelled_at timestamptz, cancel_reason text,
  booking_id uuid,
  public_code text not null unique default encode(extensions.gen_random_bytes(9), 'hex'),
  created_by text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, no)
);
create index if not exists wd_gowns_org_stage on wd.gowns (org_id, stage);

create table if not exists wd.events (
  id bigserial primary key,
  gown_id uuid not null references wd.gowns(id) on delete cascade,
  stage text not null,
  at timestamptz not null default now(),
  by_person uuid, by_name text, note text,
  undone_at timestamptz, undone_by text
);
create index if not exists wd_events_gown on wd.events (gown_id);

create table if not exists wd.photos (
  id uuid primary key default gen_random_uuid(),
  gown_id uuid not null references wd.gowns(id) on delete cascade,
  kind text not null check (kind in ('intake','mark','after','boxed','signature','other')),
  path text not null, caption text,
  at timestamptz not null default now(), by_name text, removed_at timestamptz
);
create index if not exists wd_photos_gown on wd.photos (gown_id);

create table if not exists wd.templates (
  org_id uuid not null references public.orgs(id) on delete cascade,
  key text not null,
  label text not null,
  sms_body text, email_subject text, email_body text,
  approved boolean not null default false, approved_by text, approved_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (org_id, key)
);

create table if not exists wd.messages (
  id uuid primary key default gen_random_uuid(),
  gown_id uuid references wd.gowns(id) on delete cascade,
  booking_id uuid,
  template text not null, channel text not null check (channel in ('sms','email')),
  sent_to text, body text, status text not null default 'queued', sms_send_id uuid, provider_id text, error text,
  at timestamptz not null default now(), by_name text
);

create table if not exists wd.bookings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  store_id uuid references public.stores(id),
  name text not null, mobile text, email text,
  preferred_date date, wedding_date date, service_interest text, notes text,
  status text not null default 'new' check (status in ('new','confirmed','booked_in','cancelled')),
  gown_id uuid, created_at timestamptz not null default now(), handled_by text, handled_at timestamptz
);

alter table wd.settings enable row level security; alter table wd.services enable row level security;
alter table wd.gowns enable row level security; alter table wd.events enable row level security;
alter table wd.photos enable row level security; alter table wd.templates enable row level security;
alter table wd.messages enable row level security; alter table wd.bookings enable row level security;
revoke all on all tables in schema wd from public, anon, authenticated;
grant all on all tables in schema wd to service_role;
grant usage, select on all sequences in schema wd to service_role;

insert into storage.buckets (id, name, public) values ('weddingday', 'weddingday', false) on conflict (id) do nothing;

-- The stages, in order. 'boxed' only applies to services that include a box.
create or replace function wd.stages() returns text[] language sql immutable as $$
  select array['booked','received','spotted','cleaned','inspected','pressed','boxed','certificate','ready','collected']
$$;

create or replace function wd.next_stage(p_stage text, p_box boolean) returns text language sql immutable as $$
  select s from unnest(wd.stages()) with ordinality u(s, i)
   where i > (select i2 from unnest(wd.stages()) with ordinality v(s2, i2) where s2 = p_stage)
     and (p_box or s <> 'boxed') order by i limit 1
$$;

-- Who is asking, and what they can do here: admin, staff (PIN, store co-ordinator, SameDay office) or viewer.
create or replace function wd.me(p_token text)
returns table (person_id uuid, org_id uuid, name text, role text, via text)
language plpgsql volatile security definer set search_path = '' as $$
declare w record; v_role text;
begin
  select * into w from training.who(p_token) limit 1;
  if w.org_id is null then raise exception 'Not signed in.'; end if;
  if not exists (select 1 from wd.settings s where s.org_id = w.org_id) then
    raise exception 'WeddingDay is not switched on for this business yet.';
  end if;
  v_role := case when w.via in ('crew','driver') then 'staff'
                 when w.is_admin then 'admin'
                 when exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.org_id = w.org_id and m.role = 'store_manager') then 'staff'
                 when exists (select 1 from sameday.admins a where a.user_id = auth.uid() and a.role in ('owner','admin','staff')) then 'staff'
                 when w.is_reader then 'viewer' end;
  if v_role is null then raise exception 'This login is not set up for WeddingDay. Ask the office.'; end if;
  return query select w.person_id, w.org_id, w.name, v_role, w.via;
end $$;

create or replace function wd.can_edit(p_token text) returns record
language plpgsql volatile security definer set search_path = '' as $$
declare m record;
begin
  select * into m from wd.me(p_token);
  if m.role = 'viewer' then raise exception 'View-only logins can''t change anything.'; end if;
  return m;
end $$;

create or replace function wd.gown_of(p_gown uuid, p_org uuid) returns wd.gowns
language plpgsql stable security definer set search_path = '' as $$
declare g wd.gowns;
begin
  select * into g from wd.gowns where id = p_gown and org_id = p_org;
  if not found then raise exception 'Gown not found.'; end if;
  return g;
end $$;

create or replace function wd.today() returns date language sql stable as $$ select (now() at time zone 'Australia/Melbourne')::date $$;

-- ---------- home, board ----------
create or replace function public.wd_home(p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare m record; s wd.settings;
begin
  select * into m from wd.me(p_token);
  select * into s from wd.settings where org_id = m.org_id;
  return jsonb_build_object(
    'me', jsonb_build_object('id', m.person_id, 'name', m.name, 'role', m.role, 'via', m.via,
       'org', coalesce(s.business_name, (select name from public.orgs where id = m.org_id)), 'org_id', m.org_id),
    'stores', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name), '[]') from public.stores
                where org_id = m.org_id and active and channel = 'retail'),
    'services', (select coalesce(jsonb_agg(to_jsonb(x) order by x.is_extra, x.sort, x.name), '[]') from wd.services x where x.org_id = m.org_id and x.active),
    'terms', s.terms, 'terms_approved', s.terms_approved, 'public_url', s.public_url,
    'templates', (select coalesce(jsonb_agg(jsonb_build_object('key', key, 'label', label, 'approved', approved)), '[]') from wd.templates where org_id = m.org_id),
    'new_bookings', (select count(*) from wd.bookings where org_id = m.org_id and status = 'new'));
end $$;

create or replace function public.wd_board(p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare m record;
begin
  select * into m from wd.me(p_token);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'no', g.no, 'name', g.cust_name, 'stage', g.stage,
      'store', st.name, 'store_id', g.store_id, 'due', g.due_date, 'service', g.service_name, 'docket', g.docket,
      'hold', g.hold_reason, 'fulfil', g.fulfil, 'wedding', g.wedding_date,
      'overdue', g.due_date < wd.today() and g.stage not in ('ready','collected'),
      'last_at', (select max(at) from wd.events e where e.gown_id = g.id and e.undone_at is null),
      'collected_at', case when g.stage = 'collected' then (select max(at) from wd.events e where e.gown_id = g.id and e.stage = 'collected' and e.undone_at is null) end)
      order by g.due_date nulls last, g.no), '[]')
    from wd.gowns g left join public.stores st on st.id = g.store_id
   where g.org_id = m.org_id and g.cancelled_at is null
     and (g.stage <> 'collected' or g.updated_at > now() - interval '30 days'));
end $$;

-- POS customers for the counter lookup: by mobile digits or name
create or replace function public.wd_customer_find(p_q text, p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare m record; q text := trim(coalesce(p_q, '')); d text;
begin
  select * into m from wd.can_edit(p_token) as x(person_id uuid, org_id uuid, name text, role text, via text);
  if length(q) < 3 then return '[]'; end if;
  d := regexp_replace(q, '\D', '', 'g');
  return (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.full_name, 'first', c.first_name, 'mobile', c.mobile,
            'email', c.email, 'address', concat_ws(', ', nullif(c.address1, ''), nullif(c.town, ''), nullif(c.postcode, '')),
            'store', st.name, 'last_order', c.last_order)), '[]')
    from (select * from public.customers c where c.org_id = m.org_id and not coalesce(c.is_commercial, false)
            and (case when length(d) >= 6 then regexp_replace(coalesce(c.mobile, ''), '\D', '', 'g') like '%' || right(d, 9) || '%'
                      else c.full_name ilike '%' || q || '%' end)
          order by c.last_order desc nulls last limit 8) c
    left join public.stores st on st.id = c.store_id);
end $$;

-- ---------- one gown ----------
create or replace function wd.gown_json(g wd.gowns) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(g) || jsonb_build_object(
    'store', (select name from public.stores where id = g.store_id),
    'overdue', g.due_date < wd.today() and g.stage not in ('ready','collected'),
    'next', case when g.cancelled_at is null then wd.next_stage(g.stage, g.includes_box) end,
    'events', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'stage', e.stage, 'at', e.at, 'by', e.by_name, 'note', e.note,
                'undone_at', e.undone_at, 'undone_by', e.undone_by) order by e.at), '[]') from wd.events e where e.gown_id = g.id),
    'photos', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'path', p.path, 'caption', p.caption, 'at', p.at, 'by', p.by_name) order by p.at), '[]')
                from wd.photos p where p.gown_id = g.id and p.removed_at is null),
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('template', x.template, 'channel', x.channel, 'to', x.sent_to, 'status', x.status, 'error', x.error, 'at', x.at, 'by', x.by_name) order by x.at), '[]')
                from wd.messages x where x.gown_id = g.id))
$$;

create or replace function public.wd_gown(p_id uuid, p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare m record;
begin
  select * into m from wd.me(p_token);
  return wd.gown_json(wd.gown_of(p_id, m.org_id));
end $$;

-- book in (p->>'id' null) or edit
create or replace function public.wd_gown_save(p jsonb, p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare m record; g wd.gowns; s wd.settings; svc wd.services; v_no text; v_id uuid := nullif(p->>'id', '')::uuid;
  v_pieces jsonb := coalesce(p->'pieces', '{}'); v_total int;
begin
  select * into m from wd.can_edit(p_token) as x(person_id uuid, org_id uuid, name text, role text, via text);
  if coalesce(trim(p->>'cust_name'), '') = '' then raise exception 'Customer name is needed.'; end if;
  if coalesce(trim(p->>'mobile'), '') = '' and coalesce(trim(p->>'email'), '') = '' then raise exception 'A mobile or email is needed so we can reach the customer.'; end if;
  if nullif(p->>'service_id', '') is not null then
    select * into svc from wd.services where id = (p->>'service_id')::uuid and org_id = m.org_id;
  end if;
  if (p->>'agreed_price') is not null and (p->>'quoted') is not null and (p->>'agreed_price')::numeric < (p->>'quoted')::numeric
     and coalesce(trim(p->>'price_note'), '') = '' then raise exception 'The agreed price is under the quote: add a reason.'; end if;
  select coalesce(sum(case when jsonb_typeof(value) = 'number' then value::text::int else 0 end), 0) into v_total from jsonb_each(v_pieces);
  if v_id is null then
    update wd.settings set next_no = next_no + 1 where org_id = m.org_id returning * into s;
    v_no := s.prefix || '-' || lpad((s.next_no - 1)::text, 4, '0');
    insert into wd.gowns (org_id, no, store_id, cust_name, created_by, booking_id) values
      (m.org_id, v_no, nullif(p->>'store_id', '')::uuid, trim(p->>'cust_name'), m.name, nullif(p->>'booking_id', '')::uuid)
      returning * into g;
    insert into wd.events (gown_id, stage, by_person, by_name, note) values (g.id, 'booked', m.person_id, m.name, null);
    if g.booking_id is not null then
      update wd.bookings set status = 'booked_in', gown_id = g.id, handled_by = m.name, handled_at = now() where id = g.booking_id and org_id = m.org_id;
    end if;
  else
    g := wd.gown_of(v_id, m.org_id);
  end if;
  update wd.gowns set
    store_id = coalesce(nullif(p->>'store_id', '')::uuid, store_id),
    cust_name = trim(p->>'cust_name'),
    customer_id = coalesce(nullif(p->>'customer_id', '')::uuid,
                   (select c.id from public.customers c where c.org_id = m.org_id and public.au_mobile(c.mobile) is not null
                       and public.au_mobile(c.mobile) = public.au_mobile(p->>'mobile') order by c.last_order desc nulls last limit 1)),
    mobile = nullif(trim(p->>'mobile'), ''), email = nullif(lower(trim(p->>'email')), ''), address = nullif(trim(p->>'address'), ''),
    wedding_date = nullif(p->>'wedding_date', '')::date, docket = nullif(trim(p->>'docket'), ''),
    service_id = coalesce(svc.id, service_id), service_name = coalesce(svc.name, service_name), includes_box = coalesce(svc.includes_box, includes_box),
    extras = coalesce(p->'extras', '[]'), quoted = nullif(p->>'quoted', '')::numeric, agreed_price = nullif(p->>'agreed_price', '')::numeric,
    price_note = nullif(trim(p->>'price_note'), ''), deposit = nullif(p->>'deposit', '')::numeric, deposit_note = nullif(trim(p->>'deposit_note'), ''),
    due_date = coalesce(nullif(p->>'due_date', '')::date, due_date, wd.today() + coalesce(svc.days, 35)),
    fulfil = coalesce(nullif(p->>'fulfil', ''), 'pickup'), delivery_address = nullif(trim(p->>'delivery_address'), ''),
    designer = nullif(trim(p->>'designer'), ''), colour = nullif(trim(p->>'colour'), ''), fabric = nullif(trim(p->>'fabric'), ''),
    description = nullif(trim(p->>'description'), ''), special = nullif(trim(p->>'special'), ''),
    pieces = v_pieces, pieces_total = v_total, marks = coalesce(p->'marks', '[]'), updated_at = now()
  where id = g.id returning * into g;
  return wd.gown_json(g);
end $$;

-- the customer reads the terms and signs (the signature image is uploaded first, kind 'signature')
create or replace function public.wd_ack(p_gown uuid, p_name text, p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare m record; g wd.gowns;
begin
  select * into m from wd.can_edit(p_token) as x(person_id uuid, org_id uuid, name text, role text, via text);
  g := wd.gown_of(p_gown, m.org_id);
  if coalesce(trim(p_name), '') = '' then raise exception 'The customer types their name to agree.'; end if;
  update wd.gowns set ack_name = trim(p_name), ack_at = now(), updated_at = now() where id = g.id returning * into g;
  return wd.gown_json(g);
end $$;

-- tick the next stage. 'inspected' needs grades and an after photo; 'collected' records who took it.
create or replace function public.wd_stage(p_gown uuid, p_stage text, p_extra jsonb default '{}', p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare m record; g wd.gowns; v_next text;
begin
  select * into m from wd.can_edit(p_token) as x(person_id uuid, org_id uuid, name text, role text, via text);
  g := wd.gown_of(p_gown, m.org_id);
  if g.cancelled_at is not null then raise exception 'This gown was cancelled.'; end if;
  if g.hold_reason is not null then raise exception 'This gown is on hold: %. Take it off hold first.', g.hold_reason; end if;
  v_next := wd.next_stage(g.stage, g.includes_box);
  if v_next is null then raise exception 'This gown is already collected.'; end if;
  if p_stage <> v_next then raise exception 'The next step for this gown is "%", not "%".', v_next, p_stage; end if;
  if p_stage = 'received' and g.ack_at is null then raise exception 'The customer hasn''t signed the pre-inspection report yet.'; end if;
  if p_stage = 'inspected' then
    if p_extra->'condition' is null or coalesce(p_extra->'condition'->>'overall', '') = '' then raise exception 'Grade the gown (at least Overall) to finish the post-inspection.'; end if;
    if not exists (select 1 from wd.photos where gown_id = g.id and kind = 'after' and removed_at is null) then
      raise exception 'Take at least one after photo before finishing the post-inspection.'; end if;
    update wd.gowns set condition = p_extra->'condition', post_notes = nullif(trim(p_extra->>'notes'), '') where id = g.id;
  end if;
  if p_stage = 'collected' then
    if coalesce(trim(p_extra->>'collected_by'), '') = '' then raise exception 'Who collected it (or delivered to)?'; end if;
    update wd.gowns set collected_by = trim(p_extra->>'collected_by') where id = g.id;
  end if;
  insert into wd.events (gown_id, stage, by_person, by_name, note) values (g.id, p_stage, m.person_id, m.name, nullif(trim(p_extra->>'note'), ''));
  update wd.gowns set stage = p_stage, updated_at = now() where id = g.id returning * into g;
  return wd.gown_json(g);
end $$;

create or replace function public.wd_stage_undo(p_gown uuid, p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare m record; g wd.gowns; e wd.events; v_prev text;
begin
  select * into m from wd.me(p_token);
  if m.role <> 'admin' then raise exception 'Only an admin can undo a step.'; end if;
  g := wd.gown_of(p_gown, m.org_id);
  select * into e from wd.events where gown_id = g.id and undone_at is null and stage = g.stage order by at desc limit 1;
  if e.id is null or e.stage = 'booked' then raise exception 'Nothing to undo.'; end if;
  update wd.events set undone_at = now(), undone_by = m.name where id = e.id;
  select stage into v_prev from wd.events where gown_id = g.id and undone_at is null and stage = any (wd.stages()) order by at desc limit 1;
  update wd.gowns set stage = coalesce(v_prev, 'booked'), updated_at = now() where id = g.id returning * into g;
  return wd.gown_json(g);
end $$;

create or replace function public.wd_hold(p_gown uuid, p_reason text, p_cancel boolean default false, p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare m record; g wd.gowns;
begin
  select * into m from wd.can_edit(p_token) as x(person_id uuid, org_id uuid, name text, role text, via text);
  g := wd.gown_of(p_gown, m.org_id);
  if p_cancel then
    if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for cancelling.'; end if;
    update wd.gowns set cancelled_at = now(), cancel_reason = trim(p_reason), updated_at = now() where id = g.id returning * into g;
    insert into wd.events (gown_id, stage, by_person, by_name, note) values (g.id, 'cancelled', m.person_id, m.name, trim(p_reason));
  else
    update wd.gowns set hold_reason = nullif(trim(p_reason), ''), updated_at = now() where id = g.id returning * into g;
    insert into wd.events (gown_id, stage, by_person, by_name, note) values (g.id, case when g.hold_reason is null then 'released' else 'on_hold' end, m.person_id, m.name, g.hold_reason);
  end if;
  return wd.gown_json(g);
end $$;

-- photos: the Edge Function asks for a path (permission checked here), then stores the file there
create or replace function public.wd_photo_add(p_gown uuid, p_kind text, p_caption text default null, p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare m record; g wd.gowns; v_id uuid := gen_random_uuid(); v_path text;
begin
  select * into m from wd.can_edit(p_token) as x(person_id uuid, org_id uuid, name text, role text, via text);
  g := wd.gown_of(p_gown, m.org_id);
  v_path := g.org_id || '/' || g.id || '/' || v_id || case when p_kind = 'signature' then '.png' else '.jpg' end;
  if p_kind = 'signature' then update wd.photos set removed_at = now() where gown_id = g.id and kind = 'signature' and removed_at is null; end if;
  insert into wd.photos (id, gown_id, kind, path, caption, by_name) values (v_id, g.id, p_kind, v_path, nullif(trim(p_caption), ''), m.name);
  return jsonb_build_object('id', v_id, 'path', v_path);
end $$;

create or replace function public.wd_photo_remove(p_photo uuid, p_token text default null) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare m record;
begin
  select * into m from wd.can_edit(p_token) as x(person_id uuid, org_id uuid, name text, role text, via text);
  update wd.photos p set removed_at = now() from wd.gowns g where p.id = p_photo and g.id = p.gown_id and g.org_id = m.org_id;
end $$;

-- paths this caller may see (for signing)
create or replace function public.wd_photo_paths(p_gown uuid, p_token text default null) returns text[]
language plpgsql volatile security definer set search_path = '' as $$
declare m record; g wd.gowns;
begin
  select * into m from wd.me(p_token);
  g := wd.gown_of(p_gown, m.org_id);
  return (select coalesce(array_agg(path), '{}') from wd.photos where gown_id = g.id and removed_at is null);
end $$;

-- ---------- messages (staff press Send; wording must be approved) ----------
create or replace function wd.fill(t text, g wd.gowns, b wd.bookings, s wd.settings) returns text
language sql stable security definer set search_path = '' as $$
  select replace(replace(replace(replace(replace(replace(replace(replace(coalesce(t, ''),
    '{first_name}', coalesce(nullif(initcap(split_part(trim(coalesce(g.cust_name, b.name)), ' ', 1)), ''), 'there')),
    '{gown_no}', coalesce(g.no, '')),
    '{store}', coalesce((select name from public.stores where id = coalesce(g.store_id, b.store_id)), 'our store')),
    '{due}', coalesce(to_char(g.due_date, 'FMDay FMDD FMMonth'), '')),
    '{service}', coalesce(g.service_name, b.service_interest, '')),
    '{business}', coalesce(s.business_name, (select name from public.orgs where id = s.org_id))),
    '{drop_date}', coalesce(to_char(b.preferred_date, 'FMDay FMDD FMMonth'), 'the day you picked')),
    '{link}', case when g.id is not null then s.public_url || 'g/#' || g.public_code else rtrim(s.public_url, '/') end)
$$;

create or replace function public.wd_message_prepare(p_gown uuid, p_key text, p_booking uuid default null, p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare m record; g wd.gowns; b wd.bookings; s wd.settings; t wd.templates; v_mob text; v_sms uuid; v_em uuid; v_out jsonb := '{}';
begin
  select * into m from wd.can_edit(p_token) as x(person_id uuid, org_id uuid, name text, role text, via text);
  select * into s from wd.settings where org_id = m.org_id;
  select * into t from wd.templates where org_id = m.org_id and key = p_key;
  if t.key is null then raise exception 'No message called %.', p_key; end if;
  if not t.approved then raise exception 'The "%" message is waiting for approval in Messages, so it can''t be sent yet.', t.label; end if;
  if p_gown is not null then g := wd.gown_of(p_gown, m.org_id);
  else select * into b from wd.bookings where id = p_booking and org_id = m.org_id; if b.id is null then raise exception 'Booking not found.'; end if;
  end if;
  v_mob := public.au_mobile(coalesce(g.mobile, b.mobile));
  if v_mob is not null and coalesce(t.sms_body, '') <> '' then
    insert into public.sms_sends (org_id, store_id, customer_id, category, template_key, mobile, body, is_marketing, status, scheduled_for)
    values (m.org_id, coalesce(g.store_id, b.store_id), g.customer_id, 'service', 'wd_' || p_key, v_mob, wd.fill(t.sms_body, g, b, s), false, 'queued', now())
    returning id into v_sms;
    insert into wd.messages (gown_id, booking_id, template, channel, sent_to, body, status, sms_send_id, by_name)
    values (g.id, b.id, p_key, 'sms', v_mob, wd.fill(t.sms_body, g, b, s), 'queued', v_sms, m.name);
    v_out := v_out || jsonb_build_object('sms', v_mob);
  end if;
  if coalesce(g.email, b.email) is not null and coalesce(t.email_body, '') <> '' then
    insert into wd.messages (gown_id, booking_id, template, channel, sent_to, body, status, by_name)
    values (g.id, b.id, p_key, 'email', coalesce(g.email, b.email), wd.fill(t.email_body, g, b, s), 'sending', m.name) returning id into v_em;
    v_out := v_out || jsonb_build_object('email', jsonb_build_object('message_id', v_em, 'to', coalesce(g.email, b.email),
      'subject', wd.fill(t.email_subject, g, b, s), 'body', wd.fill(t.email_body, g, b, s),
      'from_name', coalesce(s.business_name, (select name from public.orgs where id = m.org_id)),
      'reply_to', coalesce(s.reply_to, (select reply_to from public.email_settings where org_id = m.org_id)),
      'link', case when g.id is not null then s.public_url || 'g/#' || g.public_code end, 'phone', s.phone));
  end if;
  if v_out = '{}' then raise exception 'No mobile or email to send to.'; end if;
  return v_out;
end $$;

-- the Edge Function records how the email went
create or replace function public.wd_message_done(p_id uuid, p_ok boolean, p_provider text, p_error text) returns void
language sql volatile security definer set search_path = '' as $$
  update wd.messages set status = case when p_ok then 'sent' else 'failed' end, provider_id = p_provider, error = left(p_error, 300) where id = p_id
$$;

-- ---------- bookings ----------
create or replace function public.wd_bookings(p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare m record;
begin
  select * into m from wd.me(p_token);
  return (select coalesce(jsonb_agg(to_jsonb(b) || jsonb_build_object('store', st.name) order by b.status = 'new' desc, b.preferred_date nulls last, b.created_at desc), '[]')
    from wd.bookings b left join public.stores st on st.id = b.store_id
   where b.org_id = m.org_id and (b.status in ('new','confirmed') or b.created_at > now() - interval '60 days'));
end $$;

create or replace function public.wd_booking_set(p_id uuid, p_status text, p_token text default null) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare m record;
begin
  select * into m from wd.can_edit(p_token) as x(person_id uuid, org_id uuid, name text, role text, via text);
  if p_status not in ('new','confirmed','cancelled') then raise exception 'Unknown status.'; end if;
  update wd.bookings set status = p_status, handled_by = m.name, handled_at = now() where id = p_id and org_id = m.org_id;
end $$;

-- public booking form
create or replace function public.wd_booking_info(p_slug text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('ok', s.booking_open, 'business', coalesce(s.business_name, o.name), 'phone', s.phone,
    'stores', (select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name) order by st.name), '[]') from public.stores st
                where st.org_id = o.id and st.active and st.channel = 'retail'
                  and (cardinality(s.booking_stores) = 0 or st.id = any (s.booking_stores))),
    'services', (select coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'description', x.description,
                  'price', case when s.show_prices then x.price end) order by x.sort, x.name), '[]')
                 from wd.services x where x.org_id = o.id and x.active and not x.is_extra))
  from public.orgs o join wd.settings s on s.org_id = o.id where o.slug = p_slug
$$;

create or replace function public.wd_book(p_slug text, p jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare o uuid; s wd.settings; v_store uuid;
begin
  if coalesce(p->>'website', '') <> '' then return jsonb_build_object('ok', true); end if;  -- bot trap
  select s2.org_id into o from wd.settings s2 join public.orgs x on x.id = s2.org_id where x.slug = p_slug and s2.booking_open;
  if o is null then raise exception 'Online booking isn''t open. Please call or visit the store.'; end if;
  select * into s from wd.settings where org_id = o;
  if coalesce(trim(p->>'name'), '') = '' then raise exception 'Please tell us your name.'; end if;
  if public.au_mobile(p->>'mobile') is null then raise exception 'Please give an Australian mobile number.'; end if;
  if (select count(*) from wd.bookings where org_id = o and public.au_mobile(mobile) = public.au_mobile(p->>'mobile') and created_at > now() - interval '1 day') >= 3 then
    raise exception 'We already have your booking. We''ll be in touch.'; end if;
  v_store := nullif(p->>'store_id', '')::uuid;
  if v_store is not null and not exists (select 1 from public.stores where id = v_store and org_id = o) then v_store := null; end if;
  insert into wd.bookings (org_id, store_id, name, mobile, email, preferred_date, wedding_date, service_interest, notes)
  values (o, v_store, left(trim(p->>'name'), 120), public.au_mobile(p->>'mobile'), nullif(lower(trim(left(p->>'email', 200))), ''),
          nullif(p->>'preferred_date', '')::date, nullif(p->>'wedding_date', '')::date, left(p->>'service', 120), left(p->>'notes', 1000));
  return jsonb_build_object('ok', true);
end $$;

-- the customer's own page (called by the Edge Function, which signs the photo links)
create or replace function public.wd_public(p_code text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('no', g.no, 'first_name', initcap(split_part(trim(g.cust_name), ' ', 1)), 'stage', g.stage, 'includes_box', g.includes_box,
    'service', g.service_name, 'due', g.due_date, 'store', st.name, 'fulfil', g.fulfil, 'booked', g.created_at,
    'designer', g.designer, 'colour', g.colour, 'description', g.description, 'pieces', g.pieces, 'pieces_total', g.pieces_total,
    'marks', g.marks, 'special', g.special, 'condition', case when g.stage in ('inspected','pressed','boxed','certificate','ready','collected') then g.condition end,
    'post_notes', case when g.stage in ('inspected','pressed','boxed','certificate','ready','collected') then g.post_notes end,
    'cancelled', g.cancelled_at is not null, 'business', coalesce(s.business_name, o.name), 'phone', s.phone,
    'events', (select coalesce(jsonb_agg(jsonb_build_object('stage', e.stage, 'at', e.at) order by e.at), '[]') from wd.events e
                where e.gown_id = g.id and e.undone_at is null and e.stage = any (wd.stages())),
    'photos', (select coalesce(jsonb_agg(jsonb_build_object('kind', p.kind, 'path', p.path, 'caption', p.caption) order by p.at), '[]')
                from wd.photos p where p.gown_id = g.id and p.removed_at is null and p.kind in ('intake','mark','after','boxed')))
  from wd.gowns g join public.orgs o on o.id = g.org_id join wd.settings s on s.org_id = g.org_id left join public.stores st on st.id = g.store_id
  where g.public_code = p_code
$$;

-- ---------- admin: pricing, wording, settings ----------
create or replace function wd.admin_only(p_token text) returns record
language plpgsql volatile security definer set search_path = '' as $$
declare m record;
begin
  select * into m from wd.me(p_token);
  if m.role <> 'admin' then raise exception 'Only an admin can change this.'; end if;
  return m;
end $$;

create or replace function public.wd_admin(p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare m record;
begin
  select * into m from wd.me(p_token);
  if m.role not in ('admin','viewer') then raise exception 'Admins only.'; end if;
  return jsonb_build_object(
    'settings', (select to_jsonb(s) from wd.settings s where org_id = m.org_id),
    'services', (select coalesce(jsonb_agg(to_jsonb(x) order by x.is_extra, x.sort, x.name), '[]') from wd.services x where x.org_id = m.org_id),
    'templates', (select coalesce(jsonb_agg(to_jsonb(t) order by t.key), '[]') from wd.templates t where t.org_id = m.org_id),
    'stores', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name), '[]') from public.stores where org_id = m.org_id and active and channel = 'retail'));
end $$;

create or replace function public.wd_service_save(p jsonb, p_token text default null) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare m record; v_id uuid := nullif(p->>'id', '')::uuid;
begin
  select * into m from wd.admin_only(p_token) as x(person_id uuid, org_id uuid, name text, role text, via text);
  if coalesce(trim(p->>'name'), '') = '' then raise exception 'Give it a name.'; end if;
  if v_id is null then
    insert into wd.services (org_id, name) values (m.org_id, trim(p->>'name')) returning id into v_id;
  elsif not exists (select 1 from wd.services where id = v_id and org_id = m.org_id) then raise exception 'Not found.';
  end if;
  update wd.services set name = trim(p->>'name'), description = nullif(trim(p->>'description'), ''),
    price = nullif(p->>'price', '')::numeric, is_extra = coalesce((p->>'is_extra')::boolean, false),
    includes_box = coalesce((p->>'includes_box')::boolean, false), days = nullif(p->>'days', '')::int,
    active = coalesce((p->>'active')::boolean, true), sort = coalesce(nullif(p->>'sort', '')::int, 100), updated_at = now()
  where id = v_id;
  return v_id;
end $$;

create or replace function public.wd_template_save(p_key text, p_sms text, p_subject text, p_email text, p_approve boolean, p_token text default null) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare m record;
begin
  select * into m from wd.admin_only(p_token) as x(person_id uuid, org_id uuid, name text, role text, via text);
  update wd.templates set sms_body = p_sms, email_subject = p_subject, email_body = p_email,
    approved = coalesce(p_approve, false), approved_by = case when p_approve then m.name end, approved_at = case when p_approve then now() end, updated_at = now()
  where org_id = m.org_id and key = p_key;
  if not found then raise exception 'No message called %.', p_key; end if;
end $$;

create or replace function public.wd_settings_save(p jsonb, p_token text default null) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare m record;
begin
  select * into m from wd.admin_only(p_token) as x(person_id uuid, org_id uuid, name text, role text, via text);
  update wd.settings set terms = coalesce(p->>'terms', terms),
    terms_approved = coalesce((p->>'terms_approved')::boolean, terms_approved),
    booking_open = coalesce((p->>'booking_open')::boolean, booking_open),
    booking_stores = case when p ? 'booking_stores' then array(select jsonb_array_elements_text(p->'booking_stores'))::uuid[] else booking_stores end,
    show_prices = coalesce((p->>'show_prices')::boolean, show_prices),
    reply_to = case when p ? 'reply_to' then nullif(trim(p->>'reply_to'), '') else reply_to end,
    phone = case when p ? 'phone' then nullif(trim(p->>'phone'), '') else phone end,
    business_name = case when p ? 'business_name' then nullif(trim(p->>'business_name'), '') else business_name end,
    prefix = coalesce(nullif(trim(p->>'prefix'), ''), prefix), updated_at = now()
  where org_id = m.org_id;
end $$;

-- PIN picker: the same names and PINs as SameDay, for the business WeddingDay is set to
create or replace function public.wd_pin_people(p_slug text default 'mdc') returns jsonb
language sql stable security definer set search_path = '' as $$ select public.tr_pin_people(p_slug) $$;

-- ---------- access ----------
revoke all on all functions in schema wd from public, anon, authenticated;
revoke all on function public.wd_home(text), public.wd_board(text), public.wd_customer_find(text,text), public.wd_gown(uuid,text),
  public.wd_gown_save(jsonb,text), public.wd_ack(uuid,text,text), public.wd_stage(uuid,text,jsonb,text), public.wd_stage_undo(uuid,text),
  public.wd_hold(uuid,text,boolean,text), public.wd_photo_add(uuid,text,text,text), public.wd_photo_remove(uuid,text),
  public.wd_photo_paths(uuid,text), public.wd_message_prepare(uuid,text,uuid,text), public.wd_bookings(text), public.wd_booking_set(uuid,text,text),
  public.wd_booking_info(text), public.wd_book(text,jsonb), public.wd_public(text), public.wd_admin(text), public.wd_service_save(jsonb,text),
  public.wd_template_save(text,text,text,text,boolean,text), public.wd_settings_save(jsonb,text), public.wd_pin_people(text) from public;
-- PIN sessions arrive without a Supabase login, so these are open to anon; each checks the PIN session or login itself.
grant execute on function public.wd_home(text), public.wd_board(text), public.wd_customer_find(text,text), public.wd_gown(uuid,text),
  public.wd_gown_save(jsonb,text), public.wd_ack(uuid,text,text), public.wd_stage(uuid,text,jsonb,text), public.wd_stage_undo(uuid,text),
  public.wd_hold(uuid,text,boolean,text), public.wd_photo_add(uuid,text,text,text), public.wd_photo_remove(uuid,text),
  public.wd_photo_paths(uuid,text), public.wd_message_prepare(uuid,text,uuid,text), public.wd_bookings(text), public.wd_booking_set(uuid,text,text),
  public.wd_booking_info(text), public.wd_book(text,jsonb), public.wd_admin(text), public.wd_pin_people(text) to anon, authenticated;
grant execute on function public.wd_service_save(jsonb,text), public.wd_template_save(text,text,text,text,boolean,text),
  public.wd_settings_save(jsonb,text) to authenticated;
revoke all on function public.wd_message_done(uuid,boolean,text,text) from public, anon, authenticated;
grant execute on function public.wd_public(text), public.wd_message_done(uuid,boolean,text,text) to service_role;

-- ---------- the app switcher ----------
create or replace function public.my_hangr_apps() returns jsonb
language sql stable security definer set search_path to 'public', 'pg_temp' as $function$
  select coalesce(jsonb_agg(a order by ord), '[]') from (
    select 1 ord, jsonb_build_object('app','ops','name','Hangr Ops','url','https://ops.hangr.au/') a
     where exists (select 1 from public.memberships m where m.user_id = auth.uid())
        or public.is_platform_admin()
    union all
    select 2, jsonb_build_object('app','sameday','name','SameDay','url','https://sameday.hangr.au/admin/')
     where coalesce((select value from sameday.flags where key = 'live_on_hangr'), false)
       and exists (select 1 from sameday.admins s where s.user_id = auth.uid() and s.role in ('owner','admin','staff'))
    union all
    select 3, jsonb_build_object('app','lab','name','Hangr Lab','url','https://lab.hangr.au/')
     where exists (select 1 from public.lab_members l where l.user_id = auth.uid())
    union all
    select 4, jsonb_build_object('app','consultant','name','Hangr Consultant','url','https://hangr.au/app/')
     where coalesce((select live from consultant.settings where id = 1), false)
       and exists (select 1 from consultant.memberships c where c.user_id = auth.uid())
    union all
    select 5, jsonb_build_object('app','trainingday','name','TrainingDay','url','https://trainingday.hangr.au/')
     where public.is_platform_admin()
        or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.role in ('org_admin','viewer'))
        or (coalesce((select live from training.settings where id = 1), false)
            and exists (select 1 from public.person_logins l where l.external_id = auth.uid()::text))
    union all
    select 6, jsonb_build_object('app','weddingday','name','WeddingDay','url', (select s.public_url from wd.settings s order by s.updated_at limit 1))
     where exists (select 1 from wd.settings)
       and (public.is_platform_admin()
        or exists (select 1 from public.memberships m join wd.settings s on s.org_id = m.org_id
                    where m.user_id = auth.uid() and m.role in ('org_admin','viewer','store_manager')))
  ) x;
$function$;

-- ---------- Hangr Marketing: WeddingDay audience filter ('only' or 'exclude') on SMS and email campaigns ----------
create or replace function app.wd_customer(p_org uuid, p_customer uuid, p_mobile text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from wd.gowns g where g.org_id = p_org and g.cancelled_at is null
                  and (g.customer_id = p_customer or (public.au_mobile(p_mobile) is not null and public.au_mobile(g.mobile) = public.au_mobile(p_mobile))))
$$;
revoke all on function app.wd_customer(uuid,uuid,text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION app.audience(p_org uuid, p_filters jsonb)
 RETURNS TABLE(customer_id uuid, store_id uuid, tier text, quadrant text, variant text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  with prm as (select coalesce((p_filters->>'service_days')::int, 365) sd,
                      (select coalesce(service_repeat_days, 350) from sms_settings where org_id = p_org) rd,
                      (p_filters ? 'uses' and jsonb_array_length(p_filters->'uses') > 0) f_u,
                      (p_filters ? 'never_uses' and jsonb_array_length(p_filters->'never_uses') > 0) f_n,
                      (p_filters ? 'only_uses' and jsonb_array_length(p_filters->'only_uses') > 0) f_o,
                      nullif(p_filters->>'wedding', '') f_w,
                      (select services_to from orgs where id = p_org) asof)
  select v.id, v.store_id, v.tier, v.quadrant,
         case when v.tier in ('VIP','Regular') then 'vip' when v.tier = 'Lapsed' then 'lapsed' else 'casual' end
    from v_customers v join stores st on st.id = v.store_id and st.channel = 'retail' and st.active
   cross join prm
   cross join lateral (select case when v.orders_12m > 0 then v.spend_12m / v.orders_12m
                                   else v.lifetime_spend / nullif(v.order_count, 0) end as avg_ticket) t
   where v.org_id = p_org and not v.is_commercial and au_mobile(v.mobile) is not null
     and v.last_order is not null
     and (coalesce((p_filters->>'announcement')::boolean, false)
          or (select coalesce(s.marketing_min_visits, 0) <= 1
                  or (s.marketing_new_days > 0 and v.first_order < v.as_of - s.marketing_new_days)
                  or (select count(distinct o.order_date) from customer_orders o where o.customer_id = v.id) >= s.marketing_min_visits
                from sms_settings s where s.org_id = p_org))
     and v.days_since <= coalesce((p_filters->>'max_days')::int, 730)
     and v.days_since >= coalesce((p_filters->>'min_days')::int, 0)
     and (p_filters->>'max_avg_ticket' is null or t.avg_ticket < (p_filters->>'max_avg_ticket')::numeric)
     and (p_filters->>'min_avg_ticket' is null or t.avg_ticket >= (p_filters->>'min_avg_ticket')::numeric)
     and (p_filters->'stores' is null or jsonb_array_length(p_filters->'stores') = 0 or v.store_id::text in (select jsonb_array_elements_text(p_filters->'stores')))
     and (p_filters->'tiers' is null or jsonb_array_length(p_filters->'tiers') = 0 or v.tier in (select jsonb_array_elements_text(p_filters->'tiers')))
     and (p_filters->'quadrants' is null or jsonb_array_length(p_filters->'quadrants') = 0 or v.quadrant in (select jsonb_array_elements_text(p_filters->'quadrants')))
     and not exists (select 1 from sms_suppression x where x.org_id = p_org and x.mobile = au_mobile(v.mobile))
     and not exists (select 1 from do_not_contact d where d.org_id = p_org and d.customer_id = v.id)
     and (not (f_u or f_n or f_o) or exists (select 1 from customer_services cs where cs.customer_id = v.id and cs.last_used > asof - sd))
     and (not f_u or exists (select 1 from customer_services cs where cs.customer_id = v.id and cs.last_used > asof - sd
            and cs.grp in (select jsonb_array_elements_text(p_filters->'uses'))))
     and (not f_n or not exists (select 1 from customer_services cs where cs.customer_id = v.id and cs.last_used > asof - sd
            and cs.grp in (select jsonb_array_elements_text(p_filters->'never_uses'))))
     and (not f_o or not exists (select 1 from customer_services cs where cs.customer_id = v.id and cs.last_used > asof - sd
            and cs.grp not in (select jsonb_array_elements_text(p_filters->'only_uses'))))
     and (p_filters->>'service_tag' is null or not app.had_service_offer(v.id, p_filters->>'service_tag', now(), rd))
     and (f_w is null or (f_w = 'only') = app.wd_customer(p_org, v.id, v.mobile))
$function$;

CREATE OR REPLACE FUNCTION app.email_audience(p_org uuid, p_filters jsonb)
 RETURNS TABLE(customer_id uuid, store_id uuid, email text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'app'
AS $function$
  with prm as (select coalesce((p_filters->>'service_days')::int, 365) sd,
                      (p_filters ? 'uses' and jsonb_array_length(p_filters->'uses') > 0) f_u,
                      (p_filters ? 'never_uses' and jsonb_array_length(p_filters->'never_uses') > 0) f_n,
                      (p_filters ? 'only_uses' and jsonb_array_length(p_filters->'only_uses') > 0) f_o,
                      nullif(p_filters->>'wedding', '') f_w,
                      (select services_to from orgs where id = p_org) asof)
  select v.id, v.store_id, e.email
    from v_customers v join stores st on st.id = v.store_id and st.channel = 'retail' and st.active
   cross join prm
   cross join lateral (select app.customer_email(v.id) email) e
   cross join lateral (select case when v.orders_12m > 0 then v.spend_12m / v.orders_12m
                                   else v.lifetime_spend / nullif(v.order_count, 0) end as avg_ticket) t
   where v.org_id = p_org and not v.is_commercial and e.email is not null
     and v.last_order is not null
     and v.days_since <= coalesce((p_filters->>'max_days')::int, 730)
     and v.days_since >= coalesce((p_filters->>'min_days')::int, 0)
     and (p_filters->>'max_avg_ticket' is null or t.avg_ticket < (p_filters->>'max_avg_ticket')::numeric)
     and (p_filters->>'min_avg_ticket' is null or t.avg_ticket >= (p_filters->>'min_avg_ticket')::numeric)
     and (p_filters->'stores' is null or jsonb_array_length(p_filters->'stores') = 0 or v.store_id::text in (select jsonb_array_elements_text(p_filters->'stores')))
     and (p_filters->'tiers' is null or jsonb_array_length(p_filters->'tiers') = 0 or v.tier in (select jsonb_array_elements_text(p_filters->'tiers')))
     and not exists (select 1 from email_suppression x where x.org_id = p_org and x.email = e.email)
     and not exists (select 1 from do_not_contact d where d.org_id = p_org and d.customer_id = v.id)
     and (not (f_u or f_n or f_o) or exists (select 1 from customer_services cs where cs.customer_id = v.id and cs.last_used > asof - sd))
     and (not f_u or exists (select 1 from customer_services cs where cs.customer_id = v.id and cs.last_used > asof - sd
            and cs.grp in (select jsonb_array_elements_text(p_filters->'uses'))))
     and (not f_n or not exists (select 1 from customer_services cs where cs.customer_id = v.id and cs.last_used > asof - sd
            and cs.grp in (select jsonb_array_elements_text(p_filters->'never_uses'))))
     and (not f_o or not exists (select 1 from customer_services cs where cs.customer_id = v.id and cs.last_used > asof - sd
            and cs.grp not in (select jsonb_array_elements_text(p_filters->'only_uses'))))
     and (f_w is null or (f_w = 'only') = app.wd_customer(p_org, v.id, v.mobile))
$function$;

-- ---------- Master Dry Cleaners: switched on, with DRAFT services (no prices), wording and terms ----------
do $$
declare o uuid := (select id from public.orgs where slug = 'master');
begin
  if o is null then return; end if;
  insert into wd.settings (org_id, pin_business, prefix, business_name, terms) values (o, 'mdc', 'WD', 'Master Dry Cleaners',
'We have looked over your gown with you and recorded its condition, the marks we can see and every piece you are leaving with us. Only the pieces listed are in our care.

Some stains can''t be seen yet. Sugar from drinks or cake, perspiration and body oils often show up only during cleaning. We treat every mark we find, but we can''t promise every stain will come out.

Beads, sequins and trims that are glued rather than sewn, and some fabrics, dyes and linings, can loosen or change in cleaning. We test first and take care, but these are the maker''s materials.

Older gowns that have yellowed or weakened may not restore fully. We will tell you what we find before we go further.

Your gown takes 4 to 6 weeks unless we have agreed a date with you. Please collect it within 60 days of our message that it is ready.

Nothing here limits your rights under the Australian Consumer Law.')
  on conflict (org_id) do nothing;

  if not exists (select 1 from wd.services where org_id = o) then
    insert into wd.services (org_id, name, description, is_extra, includes_box, days, sort) values
    (o, 'Clean and press', 'Inspected, spotted, cleaned and hand pressed. Returned on a padded hanger in a breathable gown bag, ready to wear again or store.', false, false, 35, 10),
    (o, 'Clean, press and box', 'As clean and press, then folded with acid-free tissue into a wedding gown box with a viewing window, to keep for years.', false, true, 42, 20),
    (o, 'Long or cathedral train', 'Extra time spotting and pressing a long train.', true, false, null, 110),
    (o, 'Heavy beading, lace or embellishment', 'Hand work around beading, sequins and lace.', true, false, null, 120),
    (o, 'Heavy soiling', 'A dirty hem (grass, mud, wine) or heavy marks through the gown.', true, false, null, 130),
    (o, 'Yellowing treatment (older gown)', 'For a gown that has yellowed in storage. Quote after inspection; results are not guaranteed.', true, false, null, 140),
    (o, 'Veil', 'Cleaned and pressed with the gown.', true, false, null, 150),
    (o, 'Petticoat', 'Cleaned with the gown.', true, false, null, 160),
    (o, 'Bridesmaid or formal dress', 'Each extra dress from the wedding party.', true, false, null, 170),
    (o, 'Express (under 3 weeks)', 'Only when the plant can fit it in. Check before agreeing.', true, false, null, 180),
    (o, 'Delivery', 'Delivered to the customer''s home.', true, false, null, 190);
  end if;

  insert into wd.templates (org_id, key, label, sms_body, email_subject, email_body) values
  (o, 'booked', 'Booked in',
   'Hi {first_name}, thanks for trusting Master Dry Cleaners with your gown. It''s booked in as {gown_no}, due {due}. Your inspection report and progress: {link}',
   'Your gown is booked in ({gown_no})',
   'Hi {first_name},

Thank you for bringing your gown to {store}. It is booked in as {gown_no} and we expect it to be ready by {due}.

Your page shows the inspection report we filled in with you, the pieces you left, and where your gown is up to. We will text you when it has been cleaned and again when it is ready.'),
  (o, 'cleaned', 'Cleaned and inspected',
   'Hi {first_name}, good news: your gown {gown_no} has been cleaned and inspected. See the after photos: {link}',
   'Your gown has been cleaned ({gown_no})',
   'Hi {first_name},

Your gown has been cleaned and our specialist has inspected it. The after photos and the inspection notes are on your page.

Next it is pressed, and boxed if you chose a box. We will let you know as soon as it is ready.'),
  (o, 'ready_pickup', 'Ready to collect',
   'Hi {first_name}, your gown {gown_no} is ready to collect from Master Dry Cleaners {store}. Details: {link}',
   'Your gown is ready to collect ({gown_no})',
   'Hi {first_name},

Your gown is ready to collect from {store}. Your cleaning certificate is with it, and a copy is on your page.

Please bring this email or your docket when you come in.'),
  (o, 'ready_delivery', 'Ready for delivery',
   'Hi {first_name}, your gown {gown_no} is ready. We''ll call you to arrange delivery. Details: {link}',
   'Your gown is ready ({gown_no})',
   'Hi {first_name},

Your gown is ready, with its cleaning certificate. We will call you shortly to arrange a delivery time.'),
  (o, 'booking_confirmed', 'Online booking confirmed',
   'Hi {first_name}, thanks for booking your gown in with Master Dry Cleaners. See you at {store} on {drop_date}. Please bring every piece you want cleaned with it.',
   'Your gown drop-off is booked',
   'Hi {first_name},

Thanks for booking. We will see you at {store} on {drop_date}.

Please bring the gown and every piece you want cleaned with it, such as the veil, petticoat and belt. We will look it over with you, mark any stains, and give you a price before anything is done. It takes about 15 minutes.')
  on conflict (org_id, key) do nothing;
end $$;
