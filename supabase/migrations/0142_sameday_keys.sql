-- SameDay key register and customer access codes (22 Dec 2026).
-- Plan: AIOS plans/2026-12-22-sameday-key-register.md
--
-- Keys: every customer key we hold has a tag (K07), a home (the key safe) and is, at any moment,
-- in the safe, out with a driver, with someone else named, given back to the customer, or lost.
-- Every move is logged in key_moves; nothing is deleted.
--
-- Codes: alarm, gate, door and lockbox codes per customer, encrypted with a key kept in Vault.
-- customer_codes has RLS on and NO policies and no grants: nobody reads it as a table.
-- A code comes out only through code_reveal (owner/admin) or driver_code_reveal (driver on that
-- customer's run today, PIN entered again), and every look is written to code_views.

-- ── encryption key ─────────────────────────────────────────────────────────
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'sameday_codes_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'base64'),
      'sameday_codes_key', 'Encrypts SameDay customer alarm and access codes. Never rotate without re-encrypting customer_codes.');
  end if;
end $$;

create or replace function sameday._codes_key()
returns text language sql stable security definer
set search_path = sameday, extensions, pg_temp
as $$ select decrypted_secret from vault.decrypted_secrets where name = 'sameday_codes_key' limit 1 $$;
revoke all on function sameday._codes_key() from public, anon, authenticated;

-- ── tables ─────────────────────────────────────────────────────────────────
create table if not exists sameday.keys (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references sameday.businesses(id) on delete restrict,
  customer_id uuid not null references sameday.customers(id) on delete restrict,
  tag text not null check (length(trim(tag)) between 1 and 20),
  description text,
  copies int not null default 1 check (copies between 1 and 20),
  home text not null default 'Key safe',
  status text not null default 'safe' check (status in ('safe','out','other','returned','lost')),
  holder_driver_id uuid references sameday.drivers(id),
  holder_name text,
  since timestamptz not null default now(),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists keys_tag on sameday.keys (business_id, upper(trim(tag)));
create index if not exists keys_customer on sameday.keys (customer_id);
create index if not exists keys_holder on sameday.keys (holder_driver_id) where status = 'out';
drop trigger if exists keys_touch on sameday.keys;
create trigger keys_touch before update on sameday.keys for each row execute function sameday.touch_updated_at();

create table if not exists sameday.key_moves (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references sameday.businesses(id) on delete restrict,
  key_id uuid not null references sameday.keys(id) on delete restrict,
  action text not null check (action in ('added','edited','out','safe','other','returned','lost','found','kept')),
  to_driver_id uuid references sameday.drivers(id),
  to_name text,                 -- who has it after this move, in words
  by_driver_id uuid references sameday.drivers(id),
  by_user_id uuid,
  by_name text not null,        -- who did it, in words
  note text,
  at timestamptz not null default now()
);
create index if not exists key_moves_key on sameday.key_moves (key_id, at desc);
create index if not exists key_moves_biz on sameday.key_moves (business_id, at desc);

create table if not exists sameday.customer_codes (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references sameday.businesses(id) on delete restrict,
  customer_id uuid not null references sameday.customers(id) on delete restrict,
  label text not null check (length(trim(label)) between 1 and 40),
  secret bytea not null,
  hint text,                    -- not secret: "panel inside the back door, left"
  is_active boolean not null default true,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists customer_codes_customer on sameday.customer_codes (customer_id) where is_active;
drop trigger if exists customer_codes_touch on sameday.customer_codes;
create trigger customer_codes_touch before update on sameday.customer_codes for each row execute function sameday.touch_updated_at();

create table if not exists sameday.code_views (
  id bigint generated always as identity primary key,
  business_id uuid not null references sameday.businesses(id) on delete restrict,
  code_id uuid not null references sameday.customer_codes(id) on delete restrict,
  customer_id uuid not null,
  label text,
  driver_id uuid references sameday.drivers(id),
  user_id uuid,
  by_name text not null,
  via text not null check (via in ('driver','office')),
  at timestamptz not null default now()
);
create index if not exists code_views_biz on sameday.code_views (business_id, at desc);

-- ── access ─────────────────────────────────────────────────────────────────
alter table sameday.keys enable row level security;
alter table sameday.key_moves enable row level security;
alter table sameday.customer_codes enable row level security;
alter table sameday.code_views enable row level security;

revoke all on sameday.keys, sameday.key_moves, sameday.customer_codes, sameday.code_views from anon, authenticated, public;

drop policy if exists keys_read on sameday.keys;
create policy keys_read on sameday.keys for select to authenticated using (sameday.is_staff(business_id));
drop policy if exists key_moves_read on sameday.key_moves;
create policy key_moves_read on sameday.key_moves for select to authenticated using (sameday.is_staff(business_id));
drop policy if exists code_views_read on sameday.code_views;
create policy code_views_read on sameday.code_views for select to authenticated using (sameday.is_admin(business_id));
grant select on sameday.keys, sameday.key_moves, sameday.code_views to authenticated;
-- customer_codes: no policy and no grant, on purpose.

-- ── helpers ────────────────────────────────────────────────────────────────
create or replace function sameday._office_name()
returns text language sql stable security definer
set search_path = sameday, extensions, pg_temp
as $$
  select coalesce(
    (select nullif(trim(full_name), '') from sameday.admins where user_id = auth.uid() limit 1),
    (select email from auth.users where id = auth.uid()),
    'Office')
$$;

-- Customers on this driver's runs on this date (same rule as driver_today).
create or replace function sameday._driver_customers(p_driver uuid, p_date date)
returns table (customer_id uuid, run_stop_id uuid)
language sql stable security definer
set search_path = sameday, extensions, pg_temp
as $$
  select s.customer_id, s.id
    from sameday.run_stops s
    join sameday.run_days rd on rd.id = s.run_day_id
   where rd.service_date = p_date
     and s.customer_id is not null
     and s.status <> 'skipped'
     and coalesce(s.assigned_driver_id, rd.driver_id) = p_driver
$$;
revoke all on function sameday._office_name(), sameday._driver_customers(uuid, date) from public, anon, authenticated;

-- ── office: keys ───────────────────────────────────────────────────────────
create or replace function sameday.key_save(p_id uuid, p_customer_id uuid, p_tag text,
  p_description text default null, p_copies int default 1, p_home text default null, p_notes text default null)
returns uuid language plpgsql security definer
set search_path = sameday, extensions, pg_temp
as $$
declare v_biz uuid; v_id uuid; v_old sameday.keys;
begin
  select business_id into v_biz from sameday.customers where id = p_customer_id;
  if v_biz is null then raise exception 'Pick the customer this key belongs to.'; end if;
  if not sameday.is_staff(v_biz) then raise exception 'Not allowed'; end if;
  if coalesce(trim(p_tag), '') = '' then raise exception 'Give the key a tag, e.g. K07.'; end if;
  if exists (select 1 from sameday.keys k where k.business_id = v_biz and upper(trim(k.tag)) = upper(trim(p_tag))
             and k.id is distinct from p_id) then
    raise exception 'Tag % is already on another key.', upper(trim(p_tag));
  end if;

  if p_id is null then
    insert into sameday.keys (business_id, customer_id, tag, description, copies, home, notes)
    values (v_biz, p_customer_id, upper(trim(p_tag)), nullif(trim(p_description), ''), coalesce(p_copies, 1),
            coalesce(nullif(trim(p_home), ''), 'Key safe'), nullif(trim(p_notes), ''))
    returning id into v_id;
    insert into sameday.key_moves (business_id, key_id, action, to_name, by_user_id, by_name)
    values (v_biz, v_id, 'added', coalesce(nullif(trim(p_home), ''), 'Key safe'), auth.uid(), sameday._office_name());
    return v_id;
  end if;

  select * into v_old from sameday.keys where id = p_id and business_id = v_biz;
  if v_old.id is null then raise exception 'Key not found'; end if;
  update sameday.keys set customer_id = p_customer_id, tag = upper(trim(p_tag)),
         description = nullif(trim(p_description), ''), copies = coalesce(p_copies, 1),
         home = coalesce(nullif(trim(p_home), ''), 'Key safe'), notes = nullif(trim(p_notes), '')
   where id = p_id;
  insert into sameday.key_moves (business_id, key_id, action, by_user_id, by_name, note)
  values (v_biz, p_id, 'edited', auth.uid(), sameday._office_name(),
          nullif(concat_ws('; ',
            case when v_old.customer_id <> p_customer_id then 'customer changed' end,
            case when v_old.tag <> upper(trim(p_tag)) then 'tag ' || v_old.tag || ' to ' || upper(trim(p_tag)) end,
            case when v_old.copies <> coalesce(p_copies, 1) then 'copies ' || v_old.copies || ' to ' || coalesce(p_copies, 1) end,
            case when coalesce(v_old.description, '') <> coalesce(nullif(trim(p_description), ''), '') then 'description' end,
            case when v_old.home <> coalesce(nullif(trim(p_home), ''), 'Key safe') then 'home' end,
            case when coalesce(v_old.notes, '') <> coalesce(nullif(trim(p_notes), ''), '') then 'notes' end), ''));
  return p_id;
end $$;

-- p_action: out (to a driver), safe, other (to a named person), returned (to the customer), lost, found (back in the safe)
create or replace function sameday.key_move(p_key_id uuid, p_action text,
  p_driver_id uuid default null, p_name text default null, p_note text default null)
returns void language plpgsql security definer
set search_path = sameday, extensions, pg_temp
as $$
declare k sameday.keys; v_to text; v_drv text;
begin
  select * into k from sameday.keys where id = p_key_id;
  if k.id is null then raise exception 'Key not found'; end if;
  if not sameday.is_staff(k.business_id) then raise exception 'Not allowed'; end if;

  if p_action = 'out' then
    select display_name into v_drv from sameday.drivers where id = p_driver_id and business_id = k.business_id;
    if v_drv is null then raise exception 'Pick the driver taking it.'; end if;
    update sameday.keys set status = 'out', holder_driver_id = p_driver_id, holder_name = v_drv, since = now() where id = k.id;
    v_to := v_drv;
  elsif p_action in ('safe', 'found') then
    update sameday.keys set status = 'safe', holder_driver_id = null, holder_name = null, since = now() where id = k.id;
    v_to := k.home;
  elsif p_action = 'other' then
    if coalesce(trim(p_name), '') = '' then raise exception 'Say who has it.'; end if;
    update sameday.keys set status = 'other', holder_driver_id = null, holder_name = trim(p_name), since = now() where id = k.id;
    v_to := trim(p_name);
  elsif p_action = 'returned' then
    update sameday.keys set status = 'returned', holder_driver_id = null, holder_name = null, since = now() where id = k.id;
    v_to := 'Customer';
  elsif p_action = 'lost' then
    update sameday.keys set status = 'lost', holder_driver_id = null, holder_name = null, since = now() where id = k.id;
    v_to := null;
  else
    raise exception 'Unknown move %', p_action;
  end if;

  insert into sameday.key_moves (business_id, key_id, action, to_driver_id, to_name, by_user_id, by_name, note)
  values (k.business_id, k.id, p_action, case when p_action = 'out' then p_driver_id end, v_to,
          auth.uid(), sameday._office_name(), nullif(trim(p_note), ''));
end $$;

-- ── office: codes (owner/admin only) ───────────────────────────────────────
create or replace function sameday.codes_admin(p_business_slug text default 'mdc')
returns jsonb language plpgsql security definer
set search_path = sameday, extensions, pg_temp
as $$
declare v_biz uuid;
begin
  select id into v_biz from sameday.businesses where slug = p_business_slug;
  if not sameday.is_admin(v_biz) then raise exception 'Codes are for owners and admins'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', cc.id, 'customer_id', cc.customer_id, 'customer', c.name, 'suburb', c.suburb,
      'label', cc.label, 'hint', cc.hint, 'length', length(extensions.pgp_sym_decrypt(cc.secret, sameday._codes_key())),
      'updated_at', cc.updated_at, 'updated_by', cc.updated_by,
      'last_view', (select jsonb_build_object('by', v.by_name, 'at', v.at) from sameday.code_views v
                     where v.code_id = cc.id order by v.at desc limit 1),
      'views_30d', (select count(*) from sameday.code_views v where v.code_id = cc.id and v.at > now() - interval '30 days'))
    order by c.name, cc.label)
    from sameday.customer_codes cc join sameday.customers c on c.id = cc.customer_id
   where cc.business_id = v_biz and cc.is_active), '[]'::jsonb);
end $$;

create or replace function sameday.code_save(p_id uuid, p_customer_id uuid, p_label text,
  p_value text default null, p_hint text default null)
returns uuid language plpgsql security definer
set search_path = sameday, extensions, pg_temp
as $$
declare v_biz uuid; v_id uuid;
begin
  select business_id into v_biz from sameday.customers where id = p_customer_id;
  if v_biz is null then raise exception 'Pick the customer.'; end if;
  if not sameday.is_admin(v_biz) then raise exception 'Codes are for owners and admins'; end if;
  if coalesce(trim(p_label), '') = '' then raise exception 'Say what the code is for, e.g. Alarm.'; end if;
  if p_id is null then
    if coalesce(trim(p_value), '') = '' then raise exception 'Type the code.'; end if;
    insert into sameday.customer_codes (business_id, customer_id, label, secret, hint, updated_by)
    values (v_biz, p_customer_id, trim(p_label), extensions.pgp_sym_encrypt(trim(p_value), sameday._codes_key()),
            nullif(trim(p_hint), ''), sameday._office_name())
    returning id into v_id;
    return v_id;
  end if;
  update sameday.customer_codes set customer_id = p_customer_id, label = trim(p_label), hint = nullif(trim(p_hint), ''),
         secret = case when coalesce(trim(p_value), '') = '' then secret
                       else extensions.pgp_sym_encrypt(trim(p_value), sameday._codes_key()) end,
         updated_by = sameday._office_name()
   where id = p_id and business_id = v_biz;
  if not found then raise exception 'Code not found'; end if;
  return p_id;
end $$;

create or replace function sameday.code_reveal(p_id uuid)
returns text language plpgsql security definer
set search_path = sameday, extensions, pg_temp
as $$
declare cc sameday.customer_codes;
begin
  select * into cc from sameday.customer_codes where id = p_id and is_active;
  if cc.id is null then raise exception 'Code not found'; end if;
  if not sameday.is_admin(cc.business_id) then raise exception 'Codes are for owners and admins'; end if;
  insert into sameday.code_views (business_id, code_id, customer_id, label, user_id, by_name, via)
  values (cc.business_id, cc.id, cc.customer_id, cc.label, auth.uid(), sameday._office_name(), 'office');
  return extensions.pgp_sym_decrypt(cc.secret, sameday._codes_key());
end $$;

create or replace function sameday.code_retire(p_id uuid)
returns void language plpgsql security definer
set search_path = sameday, extensions, pg_temp
as $$
declare v_biz uuid;
begin
  select business_id into v_biz from sameday.customer_codes where id = p_id;
  if v_biz is null or not sameday.is_admin(v_biz) then raise exception 'Not allowed'; end if;
  update sameday.customer_codes set is_active = false, updated_by = sameday._office_name() where id = p_id;
end $$;

-- ── driver ─────────────────────────────────────────────────────────────────
create or replace function sameday.driver_keys(p_token text, p_service_date date default null)
returns jsonb language plpgsql security definer
set search_path = sameday, extensions, pg_temp
as $$
declare v_driver uuid; v_biz uuid; v_date date;
begin
  v_driver := sameday.driver_from_token(p_token);
  select business_id into v_biz from sameday.drivers where id = v_driver;
  v_date := coalesce(p_service_date, sameday.biz_today(v_biz));
  return jsonb_build_object(
    'stops', coalesce((select jsonb_agg(jsonb_build_object(
        'run_stop_id', dc.run_stop_id, 'customer_id', dc.customer_id,
        'keys', coalesce((select jsonb_agg(jsonb_build_object(
                    'id', k.id, 'tag', k.tag, 'description', k.description, 'copies', k.copies,
                    'status', k.status, 'mine', k.status = 'out' and k.holder_driver_id = v_driver,
                    'holder', k.holder_name, 'home', k.home, 'since', k.since) order by k.tag)
                  from sameday.keys k where k.customer_id = dc.customer_id and k.status <> 'returned'), '[]'::jsonb),
        'codes', coalesce((select jsonb_agg(jsonb_build_object('id', cc.id, 'label', cc.label, 'hint', cc.hint) order by cc.label)
                  from sameday.customer_codes cc where cc.customer_id = dc.customer_id and cc.is_active), '[]'::jsonb)))
      from sameday._driver_customers(v_driver, v_date) dc
     where exists (select 1 from sameday.keys k where k.customer_id = dc.customer_id and k.status <> 'returned')
        or exists (select 1 from sameday.customer_codes cc where cc.customer_id = dc.customer_id and cc.is_active)), '[]'::jsonb),
    'holding', coalesce((select jsonb_agg(jsonb_build_object(
        'id', k.id, 'tag', k.tag, 'description', k.description, 'customer', c.name, 'suburb', c.suburb,
        'home', k.home, 'since', k.since) order by k.since)
      from sameday.keys k join sameday.customers c on c.id = k.customer_id
     where k.status = 'out' and k.holder_driver_id = v_driver), '[]'::jsonb));
end $$;

create or replace function sameday.driver_key_take(p_token text, p_key_id uuid, p_note text default null)
returns void language plpgsql security definer
set search_path = sameday, extensions, pg_temp
as $$
declare v_driver uuid; v_biz uuid; v_name text; k sameday.keys;
begin
  v_driver := sameday.driver_from_token(p_token);
  select business_id, display_name into v_biz, v_name from sameday.drivers where id = v_driver;
  select * into k from sameday.keys where id = p_key_id and business_id = v_biz;
  if k.id is null then raise exception 'Key not found' using errcode = 'P0001'; end if;
  if not exists (select 1 from sameday._driver_customers(v_driver, sameday.biz_today(v_biz)) dc where dc.customer_id = k.customer_id) then
    raise exception 'That customer isn''t on your run today. Ask the office.' using errcode = 'P0001';
  end if;
  if k.status in ('returned', 'lost') then
    raise exception 'The register says key % is %. Ask the office.', k.tag,
      case k.status when 'lost' then 'lost' else 'back with the customer' end using errcode = 'P0001';
  end if;
  if k.status = 'out' and k.holder_driver_id = v_driver then return; end if;
  update sameday.keys set status = 'out', holder_driver_id = v_driver, holder_name = v_name, since = now() where id = k.id;
  insert into sameday.key_moves (business_id, key_id, action, to_driver_id, to_name, by_driver_id, by_name, note)
  values (v_biz, k.id, 'out', v_driver, v_name, v_driver, v_name,
          nullif(concat_ws('; ', case when k.status = 'out' then 'taken over from ' || k.holder_name
                                      when k.status = 'other' then 'taken from ' || k.holder_name end,
                                 nullif(trim(p_note), '')), ''));
end $$;

-- p_where: safe, returned (left with the customer), lost, kept (keeping it overnight; note required)
create or replace function sameday.driver_key_put(p_token text, p_key_id uuid, p_where text, p_note text default null)
returns void language plpgsql security definer
set search_path = sameday, extensions, pg_temp
as $$
declare v_driver uuid; v_biz uuid; v_name text; k sameday.keys;
begin
  v_driver := sameday.driver_from_token(p_token);
  select business_id, display_name into v_biz, v_name from sameday.drivers where id = v_driver;
  select * into k from sameday.keys where id = p_key_id and business_id = v_biz;
  if k.id is null then raise exception 'Key not found' using errcode = 'P0001'; end if;
  if not (k.status = 'out' and k.holder_driver_id = v_driver) then
    raise exception 'The register doesn''t have key % with you. Ask the office.', k.tag using errcode = 'P0001';
  end if;
  if p_where = 'kept' then
    if coalesce(trim(p_note), '') = '' then raise exception 'Say why you''re keeping it.' using errcode = 'P0001'; end if;
    insert into sameday.key_moves (business_id, key_id, action, to_driver_id, to_name, by_driver_id, by_name, note)
    values (v_biz, k.id, 'kept', v_driver, v_name, v_driver, v_name, trim(p_note));
    return;
  end if;
  if p_where not in ('safe', 'returned', 'lost') then raise exception 'Unknown' using errcode = 'P0001'; end if;
  update sameday.keys set status = p_where, holder_driver_id = null, holder_name = null, since = now() where id = k.id;
  insert into sameday.key_moves (business_id, key_id, action, to_name, by_driver_id, by_name, note)
  values (v_biz, k.id, p_where, case p_where when 'safe' then k.home when 'returned' then 'Customer' end,
          v_driver, v_name, nullif(trim(p_note), ''));
end $$;

-- PIN asked again before a code shows. Wrong PINs count towards the same lockout as sign-in.
-- Returns {ok:false, message} rather than raising, so the failed attempt and lockout commit.
create or replace function sameday.driver_code_reveal(p_token text, p_code_id uuid, p_pin text)
returns jsonb language plpgsql security definer
set search_path = sameday, extensions, pg_temp
as $$
declare v_driver uuid; v_biz uuid; v_name text; v_hash text; v_locked timestamptz; v_fails int; v_mins int;
        cc sameday.customer_codes;
begin
  v_driver := sameday.driver_from_token(p_token);
  select business_id, display_name, pin_hash, locked_until into v_biz, v_name, v_hash, v_locked
    from sameday.drivers where id = v_driver;
  select * into cc from sameday.customer_codes where id = p_code_id and business_id = v_biz and is_active;
  if cc.id is null then return jsonb_build_object('ok', false, 'message', 'That code has been taken off. Ask the office.'); end if;
  if not exists (select 1 from sameday._driver_customers(v_driver, sameday.biz_today(v_biz)) dc where dc.customer_id = cc.customer_id) then
    return jsonb_build_object('ok', false, 'message', 'That customer isn''t on your run today. Ask the office.');
  end if;
  if v_locked is not null and v_locked > now() then
    v_mins := greatest(1, ceil(extract(epoch from v_locked - now()) / 60))::int;
    return jsonb_build_object('ok', false, 'locked', true,
      'message', format('Too many wrong PINs. Try again in %s minute%s.', v_mins, case when v_mins = 1 then '' else 's' end));
  end if;
  if v_hash is null or v_hash <> crypt(coalesce(p_pin, ''), v_hash) then
    insert into sameday.driver_login_attempts (driver_id, business_id, succeeded) values (v_driver, v_biz, false);
    select count(*) into v_fails from sameday.driver_login_attempts a
     where a.driver_id = v_driver and not a.succeeded and a.attempted_at > now() - interval '15 minutes'
       and a.attempted_at > coalesce((select max(s.attempted_at) from sameday.driver_login_attempts s
                                       where s.driver_id = v_driver and s.succeeded), '-infinity'::timestamptz);
    if v_fails >= 5 then
      update sameday.drivers set locked_until = now() + interval '15 minutes' where id = v_driver;
      return jsonb_build_object('ok', false, 'locked', true, 'message', 'Too many wrong PINs. Try again in 15 minutes.');
    end if;
    return jsonb_build_object('ok', false, 'message',
      format('That PIN is not right. %s tr%s left.', 5 - v_fails, case when 5 - v_fails = 1 then 'y' else 'ies' end));
  end if;
  insert into sameday.driver_login_attempts (driver_id, business_id, succeeded) values (v_driver, v_biz, true);
  insert into sameday.code_views (business_id, code_id, customer_id, label, driver_id, by_name, via)
  values (v_biz, cc.id, cc.customer_id, cc.label, v_driver, v_name, 'driver');
  return jsonb_build_object('ok', true, 'label', cc.label, 'hint', cc.hint,
    'value', extensions.pgp_sym_decrypt(cc.secret, sameday._codes_key()));
end $$;

revoke all on function sameday.key_save(uuid,uuid,text,text,int,text,text), sameday.key_move(uuid,text,uuid,text,text),
  sameday.codes_admin(text), sameday.code_save(uuid,uuid,text,text,text), sameday.code_reveal(uuid), sameday.code_retire(uuid),
  sameday.driver_keys(text,date), sameday.driver_key_take(text,uuid,text), sameday.driver_key_put(text,uuid,text,text),
  sameday.driver_code_reveal(text,uuid,text) from public, anon;
grant execute on function sameday.key_save(uuid,uuid,text,text,int,text,text), sameday.key_move(uuid,text,uuid,text,text),
  sameday.codes_admin(text), sameday.code_save(uuid,uuid,text,text,text), sameday.code_reveal(uuid), sameday.code_retire(uuid)
  to authenticated;
grant execute on function sameday.driver_keys(text,date), sameday.driver_key_take(text,uuid,text),
  sameday.driver_key_put(text,uuid,text,text), sameday.driver_code_reveal(text,uuid,text) to anon, authenticated;

-- ── evening report: keys not back in the safe ──────────────────────────────
do $$
declare d text; marker text := E'        union all\n        select 6, d.display_name || '' is locked out until ''';
begin
  d := pg_get_functiondef('sameday.daily_report(text,date)'::regprocedure);
  if position('from keys k' in d) > 0 then return; end if;
  if position(marker in d) = 0 then raise exception 'daily_report has changed shape; add the keys line by hand'; end if;
  d := replace(d, marker,
    E'        union all\n' ||
    E'        select 5, ''Key '' || k.tag || '' ('' || c.name || '') not back in the '' || lower(k.home) || '': '' ||\n' ||
    E'               case k.status when ''out'' then ''with '' when ''other'' then ''with '' else '''' end ||\n' ||
    E'               coalesce(k.holder_name, ''?'') || '' since '' ||\n' ||
    E'               case when (k.since at time zone v_tz)::date = v_date then to_char(k.since at time zone v_tz, ''HH12:MIam'')\n' ||
    E'                    else to_char(k.since at time zone v_tz, ''Dy DD Mon'') end\n' ||
    E'          from keys k join customers c on c.id = k.customer_id\n' ||
    E'         where k.business_id = v_biz and k.status in (''out'', ''other'')\n' ||
    E'        union all\n' ||
    E'        select 5, ''Key '' || k.tag || '' ('' || c.name || '') marked lost'' ||\n' ||
    E'               coalesce('' by '' || (select m.by_name from key_moves m where m.key_id = k.id and m.action = ''lost'' order by m.at desc limit 1), '''')\n' ||
    E'          from keys k join customers c on c.id = k.customer_id\n' ||
    E'         where k.business_id = v_biz and k.status = ''lost'' and (k.since at time zone v_tz)::date = v_date\n' ||
    marker);
  execute d;
end $$;
