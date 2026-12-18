-- 0132 Hangr SDS library (AIOS plans/2026-12-18-hangr-sds-library-build.md, approved by David 18 Dec 2026).
-- One Hangr-owned library of supplier products and their safety data sheets, shared by every business.
-- Hazard facts live on each version (every sheet ever loaded is kept); a product points at its current
-- approved version. Part of Ops for every business (decision 15); only David approves a sheet (decision 18).
-- Library rows are supplier documents already published, so any signed-in login may read approved ones;
-- every write goes through security definer functions that check sds.can_admin().

create schema if not exists sds;
grant usage on schema sds to authenticated, service_role;

-- Who may write: David (platform owner, with his code), the service role (Edge Functions), or a direct
-- database session (migrations and the move, run as postgres). PostgREST sessions are 'authenticator'.
create or replace function sds.can_admin() returns boolean
language sql stable security definer set search_path to 'public', 'app', 'pg_temp' as $$
  select coalesce(auth.role(), '') = 'service_role' or session_user = 'postgres' or public.is_platform_admin() $$;
revoke all on function sds.can_admin() from public;
grant execute on function sds.can_admin() to authenticated, service_role;

create table if not exists sds.settings (
  id boolean primary key default true check (id),
  reminders_mode text not null default 'off' check (reminders_mode in ('off','test','live')),
  from_email text not null default 'sds@hangr.au',
  from_name text not null default 'Hangr',
  reply_to text not null default 'sds@hangr.au',
  due_months int not null default 54,          -- 4.5 years: ask six months before the 5-year review
  gap_days int not null default 14,
  max_rounds int not null default 3,
  updated_at timestamptz not null default now());
insert into sds.settings (id) values (true) on conflict do nothing;

create table if not exists sds.suppliers (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  website text,
  sds_page_url text,
  watch text not null default 'request' check (watch in ('adapter','request','none')),
  adapter text,
  request_email text,
  contact_name text,
  email_domains text[] not null default '{}',
  reminders_on boolean not null default true,
  notes text,
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());

create table if not exists sds.products (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references sds.suppliers(id) on delete restrict,
  name text not null,
  slug text not null,
  aliases text[] not null default '{}',
  used_for text,
  category text check (category in ('solvent','spotting','wet clean','laundry','finishing','boiler','cleaning','waste','hygiene','other')),
  status text not null default 'awaiting_sds' check (status in ('live','awaiting_sds','withdrawn')),
  current_version_id uuid,
  notes text,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (supplier_id, slug));

create table if not exists sds.versions (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references sds.products(id) on delete restrict,
  version text,
  issued date,
  file_path text not null,
  file_name text,
  sha256 text unique,
  bytes int,
  source text not null check (source in ('supplier_site','supplier_email','client_upload','hangr','move_0122')),
  source_ref text,
  hazardous boolean not null default true,
  signal_word text check (signal_word in ('Danger','Warning','None')),
  hazards text,
  ppe text,
  first_aid text,
  dangerous_goods boolean not null default false,
  dg_class text,
  un_number text,
  packing_group text,
  extracted jsonb,
  review_status text not null default 'pending' check (review_status in ('pending','approved','rejected')),
  reviewed_by text,
  reviewed_at timestamptz,
  review_note text,
  reviewed_confirmed_on date,   -- supplier confirmed "no change": restarts the five-year clock
  superseded_at timestamptz,
  created_at timestamptz not null default now());
create index if not exists versions_product on sds.versions (product_id, issued desc);

alter table sds.products drop constraint if exists products_current_version_fk;
alter table sds.products add constraint products_current_version_fk
  foreign key (current_version_id) references sds.versions(id) on delete restrict;

-- Client uploads for products the library lacks (private bucket sds-inbox until David accepts).
create table if not exists sds.submissions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references sameday.businesses(id) on delete cascade,
  chemical_id uuid references sameday.chemicals(id) on delete set null,
  supplier_text text,
  product_text text,
  file_path text,
  sha256 text,
  status text not null default 'pending' check (status in ('pending','accepted','rejected')),
  product_id uuid references sds.products(id),
  version_id uuid references sds.versions(id),
  note text,
  submitted_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());

-- What the monthly supplier check found.
create table if not exists sds.watch_findings (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references sds.suppliers(id) on delete cascade,
  url text not null,
  title text,
  found_version text,
  found_issued date,
  sha256 text,
  bytes int,
  last_modified text,
  product_id uuid references sds.products(id),
  status text not null default 'new' check (status in ('new','queued','loaded','same','ignored')),
  run_at timestamptz not null default now());
create index if not exists watch_findings_supplier on sds.watch_findings (supplier_id, url, run_at desc);

-- Per business: a product it uses got a new approved sheet.
create table if not exists sds.notices (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references sameday.businesses(id) on delete cascade,
  chemical_id uuid references sameday.chemicals(id) on delete cascade,
  product_id uuid not null references sds.products(id),
  from_version_id uuid references sds.versions(id),
  to_version_id uuid not null references sds.versions(id),
  changes jsonb not null default '{}',
  needs_risk_review boolean not null default false,
  created_at timestamptz not null default now(),
  seen_at timestamptz,
  seen_by text);
create index if not exists notices_biz on sds.notices (business_id, seen_at);

-- Renewal reminders sent to suppliers (decision 14) and mail received at sds@hangr.au (decision 16).
create table if not exists sds.supplier_requests (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references sds.suppliers(id) on delete cascade,
  product_ids uuid[] not null,
  round int not null default 1,
  sent_at timestamptz not null default now(),
  to_email text,
  resend_id text,
  status text not null default 'sent' check (status in ('sent','replied_new','replied_no_change','bounced','escalated','closed')),
  note text);
create index if not exists supplier_requests_supplier on sds.supplier_requests (supplier_id, sent_at desc);

create table if not exists sds.inbound_mail (
  id uuid primary key default gen_random_uuid(),
  received_at timestamptz not null default now(),
  from_email text,
  subject text,
  message_id text unique,
  in_reply_to text,
  supplier_id uuid references sds.suppliers(id),
  attachments int not null default 0,
  outcome text,
  detail jsonb);

-- Touch updated_at.
create or replace function sds.touch() returns trigger language plpgsql set search_path to 'pg_temp' as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists suppliers_touch on sds.suppliers;
create trigger suppliers_touch before update on sds.suppliers for each row execute function sds.touch();
drop trigger if exists products_touch on sds.products;
create trigger products_touch before update on sds.products for each row execute function sds.touch();
drop trigger if exists submissions_touch on sds.submissions;
create trigger submissions_touch before update on sds.submissions for each row execute function sds.touch();

-- RLS: approved library rows are readable by any signed-in login (no per-row functions); the rest has
-- no policies, so it's reached only through the functions below.
alter table sds.settings enable row level security;
alter table sds.suppliers enable row level security;
alter table sds.products enable row level security;
alter table sds.versions enable row level security;
alter table sds.submissions enable row level security;
alter table sds.watch_findings enable row level security;
alter table sds.notices enable row level security;
alter table sds.supplier_requests enable row level security;
alter table sds.inbound_mail enable row level security;
drop policy if exists suppliers_read on sds.suppliers;
create policy suppliers_read on sds.suppliers for select to authenticated using (true);
drop policy if exists products_read on sds.products;
create policy products_read on sds.products for select to authenticated using (status <> 'withdrawn');
drop policy if exists versions_read on sds.versions;
create policy versions_read on sds.versions for select to authenticated using (review_status = 'approved');
grant select (id, slug, name, website) on sds.suppliers to authenticated;
grant select on sds.products to authenticated;
grant select (id, product_id, version, issued, file_path, file_name, source, hazardous, signal_word, hazards, ppe,
  first_aid, dangerous_goods, dg_class, un_number, packing_group, review_status, reviewed_at, reviewed_confirmed_on,
  superseded_at, created_at) on sds.versions to authenticated;
grant all on all tables in schema sds to service_role;

-- Private bucket for client uploads and mail to sds@hangr.au. Reached only through the Edge Functions.
insert into storage.buckets (id, name, public) values ('sds-inbox', 'sds-inbox', false) on conflict (id) do nothing;

-- ── Reading ───────────────────────────────────────────────────────────────────────────────────────
-- Search the library (any SameDay staff login or David). Current version summary per product.
create or replace function sds.library_search(p_q text default null, p_supplier uuid default null)
returns jsonb language plpgsql stable security definer set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if not (sameday.is_staff() or sds.can_admin()) then raise exception 'not allowed'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'supplier_id', s.id, 'supplier', s.name, 'aliases', p.aliases,
      'used_for', p.used_for, 'category', p.category, 'status', p.status,
      'version', v.version, 'issued', v.issued, 'signal_word', v.signal_word,
      'dangerous_goods', v.dangerous_goods, 'dg_class', v.dg_class, 'file_path', v.file_path)
      order by s.name, p.name)
    from sds.products p join sds.suppliers s on s.id = p.supplier_id
    left join sds.versions v on v.id = p.current_version_id
    where p.status <> 'withdrawn'
      and (p_supplier is null or p.supplier_id = p_supplier)
      and (p_q is null or p_q = '' or p.name ilike '%' || p_q || '%'
           or exists (select 1 from unnest(p.aliases) a where a ilike '%' || p_q || '%'))), '[]'::jsonb);
end $$;

-- One product with its version history.
create or replace function sds.product_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if not (sameday.is_staff() or sds.can_admin()) then raise exception 'not allowed'; end if;
  return (select jsonb_build_object(
      'product', to_jsonb(p) - 'notes', 'supplier', s.name,
      'current', (select to_jsonb(v) - 'extracted' from sds.versions v where v.id = p.current_version_id),
      'versions', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'issued', v.issued,
          'file_path', v.file_path, 'source', v.source, 'review_status', v.review_status, 'superseded_at', v.superseded_at)
          order by v.issued desc nulls last, v.created_at desc)
        from sds.versions v where v.product_id = p.id and (v.review_status = 'approved' or sds.can_admin())), '[]'))
    from sds.products p join sds.suppliers s on s.id = p.supplier_id where p.id = p_id);
end $$;

-- ── Writing (David / service role only) ───────────────────────────────────────────────────────────
create or replace function sds.slugify(p text) returns text language sql immutable set search_path to 'pg_temp' as $$
  select trim(both '-' from regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', '-', 'g')) $$;

create or replace function sds.supplier_upsert(p jsonb)
returns uuid language plpgsql security definer set search_path to 'sds', 'public', 'pg_temp' as $$
declare v_id uuid := nullif(p->>'id', '')::uuid; v_slug text := coalesce(nullif(p->>'slug', ''), sds.slugify(p->>'name'));
begin
  if not sds.can_admin() then raise exception 'Hangr only'; end if;
  if v_id is null then select id into v_id from sds.suppliers where slug = v_slug; end if;
  if v_id is null then
    insert into sds.suppliers (slug, name) values (v_slug, p->>'name') returning id into v_id;
  end if;
  update sds.suppliers set
    name = coalesce(p->>'name', name), website = case when p ? 'website' then p->>'website' else website end,
    sds_page_url = case when p ? 'sds_page_url' then p->>'sds_page_url' else sds_page_url end,
    watch = coalesce(p->>'watch', watch), adapter = case when p ? 'adapter' then p->>'adapter' else adapter end,
    request_email = case when p ? 'request_email' then p->>'request_email' else request_email end,
    contact_name = case when p ? 'contact_name' then p->>'contact_name' else contact_name end,
    email_domains = case when p ? 'email_domains' then array(select jsonb_array_elements_text(p->'email_domains')) else email_domains end,
    reminders_on = coalesce((p->>'reminders_on')::boolean, reminders_on),
    notes = case when p ? 'notes' then p->>'notes' else notes end
  where id = v_id;
  return v_id;
end $$;

create or replace function sds.product_upsert(p jsonb)
returns uuid language plpgsql security definer set search_path to 'sds', 'public', 'pg_temp' as $$
declare v_id uuid := nullif(p->>'id', '')::uuid; v_sup uuid := nullif(p->>'supplier_id', '')::uuid;
        v_slug text := coalesce(nullif(p->>'slug', ''), sds.slugify(p->>'name'));
begin
  if not sds.can_admin() then raise exception 'Hangr only'; end if;
  if v_id is null then select id into v_id from sds.products where supplier_id = v_sup and slug = v_slug; end if;
  if v_id is null then
    insert into sds.products (supplier_id, name, slug) values (v_sup, p->>'name', v_slug) returning id into v_id;
  end if;
  update sds.products set
    name = coalesce(p->>'name', name),
    aliases = case when p ? 'aliases' then array(select jsonb_array_elements_text(p->'aliases')) else aliases end,
    used_for = case when p ? 'used_for' then p->>'used_for' else used_for end,
    category = case when p ? 'category' then p->>'category' else category end,
    status = case when p->>'status' = 'withdrawn' then 'withdrawn'
                  when current_version_id is null then 'awaiting_sds' else 'live' end,
    notes = case when p ? 'notes' then p->>'notes' else notes end,
    updated_by = coalesce(p->>'by', updated_by)
  where id = v_id;
  return v_id;
end $$;

-- A new sheet arrives (upload, watch, email, client): stored as a pending version.
create or replace function sds.version_add(p jsonb)
returns uuid language plpgsql security definer set search_path to 'sds', 'public', 'pg_temp' as $$
declare v_id uuid;
begin
  if not sds.can_admin() then raise exception 'Hangr only'; end if;
  if p->>'sha256' is not null and exists (select 1 from sds.versions where sha256 = p->>'sha256') then
    raise exception 'duplicate: this exact file is already in the library';
  end if;
  insert into sds.versions (product_id, version, issued, file_path, file_name, sha256, bytes, source, source_ref,
      hazardous, signal_word, hazards, ppe, first_aid, dangerous_goods, dg_class, un_number, packing_group, extracted)
  values ((p->>'product_id')::uuid, p->>'version', nullif(p->>'issued', '')::date, p->>'file_path', p->>'file_name',
      p->>'sha256', nullif(p->>'bytes', '')::int, coalesce(p->>'source', 'hangr'), p->>'source_ref',
      coalesce((p->>'hazardous')::boolean, true), nullif(p->>'signal_word', ''), p->>'hazards', p->>'ppe', p->>'first_aid',
      coalesce((p->>'dangerous_goods')::boolean, false), p->>'dg_class', p->>'un_number', p->>'packing_group', p->'extracted')
  returning id into v_id;
  return v_id;
end $$;

-- Edit a pending version's fields before approving it.
create or replace function sds.version_set(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if not sds.can_admin() then raise exception 'Hangr only'; end if;
  update sds.versions set
    version = case when p ? 'version' then p->>'version' else version end,
    issued = case when p ? 'issued' then nullif(p->>'issued', '')::date else issued end,
    hazardous = coalesce((p->>'hazardous')::boolean, hazardous),
    signal_word = case when p ? 'signal_word' then nullif(p->>'signal_word', '') else signal_word end,
    hazards = case when p ? 'hazards' then p->>'hazards' else hazards end,
    ppe = case when p ? 'ppe' then p->>'ppe' else ppe end,
    first_aid = case when p ? 'first_aid' then p->>'first_aid' else first_aid end,
    dangerous_goods = coalesce((p->>'dangerous_goods')::boolean, dangerous_goods),
    dg_class = case when p ? 'dg_class' then p->>'dg_class' else dg_class end,
    un_number = case when p ? 'un_number' then p->>'un_number' else un_number end,
    packing_group = case when p ? 'packing_group' then p->>'packing_group' else packing_group end
  where id = p_id and review_status = 'pending';
  if not found then raise exception 'only a pending version can be edited'; end if;
end $$;

-- Five-year list: current sheets at or past the reminder point, plus products with no sheet.
create or replace function sds.renewal_due()
returns table (supplier_id uuid, supplier text, product_id uuid, product text, version_id uuid, version text,
               issued date, review_from date, reason text)
language sql stable security definer set search_path to 'sds', 'public', 'pg_temp' as $$
  select s.id, s.name, p.id, p.name, v.id, v.version, v.issued,
         coalesce(v.reviewed_confirmed_on, v.issued),
         case when v.id is null then 'no sheet'
              when coalesce(v.reviewed_confirmed_on, v.issued) < current_date - interval '5 years' then 'over 5 years'
              else 'due within 6 months' end
  from sds.products p join sds.suppliers s on s.id = p.supplier_id
  left join sds.versions v on v.id = p.current_version_id
  cross join sds.settings st
  where sds.can_admin() and p.status <> 'withdrawn'
    and (v.id is null or coalesce(v.reviewed_confirmed_on, v.issued) < current_date - make_interval(months => st.due_months))
  order by s.name, p.name $$;

-- Who uses what (Workroom only).
create or replace function sds.coverage()
returns jsonb language plpgsql stable security definer set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if not sds.can_admin() then raise exception 'Hangr only'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('product_id', p.id, 'product', p.name, 'supplier', s.name,
      'status', p.status, 'businesses', (select count(distinct c.business_id) from sameday.chemicals c
                                         where c.product_id = p.id and c.is_active)) order by s.name, p.name)
    from sds.products p join sds.suppliers s on s.id = p.supplier_id), '[]'::jsonb);
end $$;

revoke all on all functions in schema sds from public;
grant execute on function sds.library_search(text, uuid), sds.product_get(uuid) to authenticated, service_role;
grant execute on function sds.supplier_upsert(jsonb), sds.product_upsert(jsonb), sds.version_add(jsonb),
  sds.version_set(uuid, jsonb), sds.renewal_due(), sds.coverage(), sds.slugify(text)
  to authenticated, service_role;
