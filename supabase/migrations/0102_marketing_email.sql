-- 0102 Hangr Marketing step 6: customer email on top of SMS (11 Dec 2026; AIOS plans/2026-12-11-hangr-marketing.md).
-- David's calls: email is an extra, not a replacement (SMS flows untouched, email has its own cap, default 2 a month,
-- and its own send log and unsubscribe); every business sends from hangr.au (already verified in Resend) with its
-- own reply-to. Sending: Edge Function email-send (pg_cron every 5 minutes, Resend batch API, one-click
-- unsubscribe header). Results against a hold-back like SMS. Sign-ups: ops.hangr.au/join/?b=<org slug>
-- (double opt-in: a confirm email first), unsubscribe: ops.hangr.au/u/?t=<token>.

-- per business sending settings
create table if not exists public.email_settings (
  org_id uuid primary key references public.orgs(id) on delete cascade,
  mode text not null default 'off' check (mode in ('off','test','live')),   -- off: only test sends and sign-up confirmations
  from_local text not null default 'news',          -- <from_local>@hangr.au
  reply_to text,                                    -- default reply-to (a brand's own reply_to wins)
  test_email text,                                  -- in test mode campaigns go only to this address
  cap_per_month int not null default 2,             -- marketing emails per customer per 30 days
  control_pct int not null default 10,              -- held back to measure results
  footer text,                                      -- who it's from: business name, address (Spam Act identification)
  updated_at timestamptz not null default now());
alter table public.email_settings enable row level security;
create policy email_settings_read on public.email_settings for select
  using (org_id = any ((select app.reader_org_ids())::uuid[]) or org_id = any ((select app.workroom_org_ids())::uuid[]));

-- emails need a PNG logo on a public address (email clients don't show SVG or data: images)
alter table public.mkt_brands add column if not exists logo_png text;
alter table public.mkt_brands add column if not exists reply_to text;

-- who can build email campaigns for a business: its admins and Hangr's workroom
create or replace function app.email_editor_org_ids() returns uuid[]
language sql stable security definer set search_path = public, app as $$
  select coalesce(array_agg(distinct x), '{}') from unnest(app.admin_org_ids() || app.workroom_org_ids()) x
$$;

create or replace function app.norm_email(p text) returns text language sql immutable as $$
  select case when lower(trim(p)) ~ '^[a-z0-9._%+''-]+@[a-z0-9.-]+\.[a-z]{2,}$' then lower(trim(p)) end
$$;

-- email sign-ups (counter QR card, website, sign-up page). Kept apart from customers.email because a POS
-- re-upload overwrites that column. Consent is recorded per address (Spam Act).
create table if not exists public.email_contacts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  brand_id uuid references public.mkt_brands(id) on delete set null,
  customer_id uuid references public.customers(id) on delete set null,
  store_id uuid references public.stores(id) on delete set null,
  email text not null, first_name text, mobile text,
  source text not null default 'signup' check (source in ('signup','counter','website','manual')),
  consent_text text,
  status text not null default 'pending' check (status in ('pending','confirmed')),
  confirm_token uuid not null default gen_random_uuid() unique,
  keyed_in_pos boolean not null default false,       -- the VA has typed it into My Clean POS
  created_at timestamptz not null default now(), confirmed_at timestamptz);
create unique index if not exists email_contacts_org_email on public.email_contacts (org_id, email);
alter table public.email_contacts enable row level security;
create policy email_contacts_read on public.email_contacts for select
  using (org_id = any ((select app.reader_org_ids())::uuid[]) or org_id = any ((select app.workroom_org_ids())::uuid[]));

-- the email a customer is sent at: a confirmed sign-up wins over the POS address
create or replace function app.customer_email(p_customer uuid) returns text
language sql stable security definer set search_path = public, app as $$
  select coalesce((select ec.email from email_contacts ec where ec.customer_id = p_customer and ec.status = 'confirmed'
                    order by ec.confirmed_at desc limit 1),
                  (select app.norm_email(c.email) from customers c where c.id = p_customer))
$$;

create table if not exists public.email_suppression (
  org_id uuid not null references public.orgs(id) on delete cascade,
  email text not null,
  reason text not null,                              -- unsubscribed, bounced, complained, admin
  source text,
  at timestamptz not null default now(),
  primary key (org_id, email));
alter table public.email_suppression enable row level security;
create policy email_suppression_read on public.email_suppression for select
  using (org_id = any ((select app.reader_org_ids())::uuid[]) or org_id = any ((select app.workroom_org_ids())::uuid[]));

create table if not exists public.email_campaigns (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  brand_id uuid references public.mkt_brands(id) on delete set null,
  kind text not null default 'offer' check (kind in ('offer','announcement')),   -- announcement: everyone picked, no hold-back, not counted as marketing
  name text not null,
  subject text not null default '',
  preheader text,
  blocks jsonb not null default '[]',               -- [{t:'heading'|'text'|'image'|'offer'|'button'|'divider', ...}]
  filters jsonb not null default '{}',              -- same filters as SMS one-off campaigns
  include_signups boolean not null default false,   -- also confirmed sign-ups who aren't customers yet
  reply_to text,
  starts_on date,
  status text not null default 'draft' check (status in ('draft','approved','cancelled')),
  sends int,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  approved_by uuid, approved_at timestamptz);
create index if not exists email_campaigns_org on public.email_campaigns (org_id, created_at desc);
alter table public.email_campaigns enable row level security;
create policy email_campaigns_read on public.email_campaigns for select
  using (org_id = any ((select app.reader_org_ids())::uuid[]) or org_id = any ((select app.workroom_org_ids())::uuid[]));

create table if not exists public.email_sends (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  campaign_id uuid references public.email_campaigns(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  contact_id uuid references public.email_contacts(id) on delete set null,
  store_id uuid,
  email text not null,
  vars jsonb not null default '{}',                 -- first_name, store, code, review_url for the template
  category text not null check (category in ('campaign','announcement','test','confirm')),
  is_marketing boolean not null default true,
  is_control boolean not null default false,
  status text not null default 'queued' check (status in ('queued','held','sending','sent','delivered','bounced','failed','suppressed','cancelled')),
  scheduled_for timestamptz,
  token uuid not null default gen_random_uuid() unique,   -- unsubscribe link
  provider_id text, error text,
  sent_at timestamptz, delivered_at timestamptz, opened_at timestamptz, clicked_at timestamptz,
  bounced_at timestamptz, complained_at timestamptz, unsubscribed_at timestamptz,
  created_at timestamptz not null default now());
create index if not exists email_sends_queue on public.email_sends (status, scheduled_for) where status = 'queued';
create index if not exists email_sends_campaign on public.email_sends (campaign_id);
create index if not exists email_sends_customer on public.email_sends (customer_id, created_at);
create index if not exists email_sends_provider on public.email_sends (provider_id);
alter table public.email_sends enable row level security;
create policy email_sends_read on public.email_sends for select
  using (org_id = any ((select app.reader_org_ids())::uuid[]) or org_id = any ((select app.workroom_org_ids())::uuid[]));

create table if not exists public.email_events (
  id bigint generated always as identity primary key,
  org_id uuid, send_id uuid references public.email_sends(id) on delete cascade,
  type text not null, data jsonb, at timestamptz not null default now());
create index if not exists email_events_send on public.email_events (send_id);
alter table public.email_events enable row level security;   -- service role only

-- public bucket for pictures used in emails (email clients can't open signed links)
insert into storage.buckets (id, name, public) values ('email-images', 'email-images', true) on conflict (id) do nothing;
drop policy if exists email_images_add on storage.objects;
create policy email_images_add on storage.objects for insert to authenticated
  with check (bucket_id = 'email-images' and (storage.foldername(name))[1] = any ((select app.email_editor_org_ids())::text[]));

-- marketing emails to a customer in the 30 days before p_at
create or replace function app.email_count(p_customer uuid, p_at timestamptz) returns int
language sql stable as $$
  select count(*)::int from email_sends where customer_id = p_customer and is_marketing
     and status in ('queued','held','sending','sent','delivered')
     and coalesce(scheduled_for, created_at) between p_at - interval '30 days' and p_at
$$;

-- who a campaign reaches: the SMS audience rules (retail, not commercial, last order window, tiers, stores, services,
-- do-not-contact) but needing an email address instead of a mobile, and the email unsubscribe list instead of STOP
create or replace function app.email_audience(p_org uuid, p_filters jsonb)
returns table (customer_id uuid, store_id uuid, email text)
language sql stable security definer set search_path = public, app as $$
  with prm as (select coalesce((p_filters->>'service_days')::int, 365) sd,
                      (p_filters ? 'uses' and jsonb_array_length(p_filters->'uses') > 0) f_u,
                      (p_filters ? 'never_uses' and jsonb_array_length(p_filters->'never_uses') > 0) f_n,
                      (p_filters ? 'only_uses' and jsonb_array_length(p_filters->'only_uses') > 0) f_o,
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
$$;

-- save a draft (new when p_id is null). Returns its id.
create or replace function public.email_campaign_save(p_org uuid, p_id uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public, app as $$
declare v uuid := p_id;
begin
  if not (p_org = any (app.email_editor_org_ids())) then raise exception 'not allowed'; end if;
  if v is null then
    insert into email_campaigns (org_id, name) values (p_org, coalesce(nullif(trim(p->>'name'), ''), 'New email')) returning id into v;
  elsif not exists (select 1 from email_campaigns where id = v and org_id = p_org and status = 'draft') then
    raise exception 'only drafts can be changed';
  end if;
  update email_campaigns set
    brand_id = nullif(p->>'brand_id', '')::uuid,
    kind = coalesce(nullif(p->>'kind', ''), 'offer'),
    name = coalesce(nullif(trim(p->>'name'), ''), name),
    subject = coalesce(p->>'subject', ''),
    preheader = nullif(p->>'preheader', ''),
    blocks = coalesce(p->'blocks', '[]'),
    filters = coalesce(p->'filters', '{}'),
    include_signups = coalesce((p->>'include_signups')::boolean, false),
    reply_to = app.norm_email(p->>'reply_to'),
    starts_on = nullif(p->>'starts_on', '')::date,
    updated_at = now()
  where id = v;
  return v;
end $$;

-- how many it would reach now
create or replace function public.email_campaign_preview(p_org uuid, p_filters jsonb, p_kind text, p_signups boolean)
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare s email_settings; n int; sg int := 0; ann boolean := p_kind = 'announcement';
begin
  if not (p_org = any (app.email_editor_org_ids() || app.reader_org_ids())) then raise exception 'not allowed'; end if;
  select * into s from email_settings where org_id = p_org;
  select count(*) into n from app.email_audience(p_org, p_filters) a
   where ann or app.email_count(a.customer_id, now()) < coalesce(s.cap_per_month, 2);
  if p_signups then
    select count(*) into sg from email_contacts ec where ec.org_id = p_org and ec.status = 'confirmed' and ec.customer_id is null
       and not exists (select 1 from email_suppression x where x.org_id = p_org and x.email = ec.email);
  end if;
  n := least(n, coalesce((p_filters->>'limit')::int, n));
  return jsonb_build_object('customers', n, 'signups', sg,
    'held_back', case when ann then 0 else round((n + sg) * coalesce(s.control_pct, 10) / 100.0) end,
    'with_email', (select count(*) from customers c where c.org_id = p_org and not c.is_commercial and app.customer_email(c.id) is not null));
end $$;

-- approve: builds the send list from today's audience and queues it for the start date (10am Melbourne)
create or replace function public.email_campaign_approve(p_campaign uuid) returns int
language plpgsql security definer set search_path = public, app as $$
declare c email_campaigns; s email_settings; a record; n int := 0; ann boolean; ctl boolean; lim int;
        at timestamptz; st text;
begin
  select * into c from email_campaigns where id = p_campaign;
  if c.id is null or not is_org_admin(c.org_id) then raise exception 'admins only'; end if;
  if c.status <> 'draft' then raise exception 'campaign is %', c.status; end if;
  if coalesce(trim(c.subject), '') = '' or jsonb_array_length(c.blocks) = 0 then raise exception 'give it a subject and some content first'; end if;
  select * into s from email_settings where org_id = c.org_id;
  ann := c.kind = 'announcement';
  lim := coalesce((c.filters->>'limit')::int, 1000000);
  at := greatest(now(), coalesce((c.starts_on::timestamp + time '10:00') at time zone 'Australia/Melbourne', now()));
  for a in select x.*, (select name from stores where id = x.store_id) store_name from app.email_audience(c.org_id, c.filters) x order by random() loop
    exit when n >= lim;
    if not ann and app.email_count(a.customer_id, at) >= coalesce(s.cap_per_month, 2) then continue; end if;
    ctl := not ann and random() * 100 < coalesce(s.control_pct, 10);
    insert into email_sends (org_id, campaign_id, customer_id, store_id, email, vars, category, is_marketing, is_control, status, scheduled_for)
    select c.org_id, c.id, a.customer_id, a.store_id, a.email,
           jsonb_build_object('first_name', cu.first_name, 'store', a.store_name, 'code', public.referral_code(a.customer_id),
                              'review_url', coalesce((select st2.google_review_url from stores st2 where st2.id = a.store_id), '')),
           case when ann then 'announcement' else 'campaign' end, not ann, ctl, case when ctl then 'held' else 'queued' end, at
      from customers cu where cu.id = a.customer_id;
    n := n + 1;
  end loop;
  if c.include_signups then
    for a in select ec.* from email_contacts ec where ec.org_id = c.org_id and ec.status = 'confirmed' and ec.customer_id is null
               and not exists (select 1 from email_suppression x where x.org_id = c.org_id and x.email = ec.email) loop
      ctl := not ann and random() * 100 < coalesce(s.control_pct, 10);
      insert into email_sends (org_id, campaign_id, contact_id, store_id, email, vars, category, is_marketing, is_control, status, scheduled_for)
      values (c.org_id, c.id, a.id, a.store_id, a.email, jsonb_build_object('first_name', a.first_name, 'store', (select name from stores where id = a.store_id)),
              case when ann then 'announcement' else 'campaign' end, not ann, ctl, case when ctl then 'held' else 'queued' end, at);
      n := n + 1;
    end loop;
  end if;
  update email_campaigns set status = 'approved', approved_by = auth.uid(), approved_at = now(), sends = n, updated_at = now() where id = c.id;
  return n;
end $$;

create or replace function public.email_campaign_cancel(p_campaign uuid) returns int
language plpgsql security definer set search_path = public, app as $$
declare c email_campaigns; n int;
begin
  select * into c from email_campaigns where id = p_campaign;
  if c.id is null or not (c.org_id = any (app.email_editor_org_ids())) then raise exception 'not allowed'; end if;
  update email_sends set status = 'cancelled' where campaign_id = c.id and status in ('queued','held');
  get diagnostics n = row_count;
  update email_campaigns set status = 'cancelled', updated_at = now() where id = c.id;
  return n;
end $$;

-- a test copy of a campaign to one address (goes in every mode, even off)
create or replace function public.email_send_test(p_campaign uuid, p_email text) returns uuid
language plpgsql security definer set search_path = public, app as $$
declare c email_campaigns; v uuid; e text := app.norm_email(p_email);
begin
  select * into c from email_campaigns where id = p_campaign;
  if c.id is null or not (c.org_id = any (app.email_editor_org_ids())) then raise exception 'not allowed'; end if;
  if e is null then raise exception 'that email address doesn''t look right'; end if;
  insert into email_sends (org_id, campaign_id, email, vars, category, is_marketing, status, scheduled_for)
  values (c.org_id, c.id, e, jsonb_build_object('first_name', 'Sarah', 'store', 'Albert Park', 'code', 'SARAH75', 'review_url', ''), 'test', false, 'queued', now())
  returning id into v;
  return v;
end $$;

create or replace function public.email_settings_save(p_org uuid, p jsonb) returns void
language plpgsql security definer set search_path = public, app as $$
begin
  if not is_org_admin(p_org) then raise exception 'admins only'; end if;
  insert into email_settings (org_id) values (p_org) on conflict do nothing;
  update email_settings set
    mode = coalesce(nullif(p->>'mode', ''), mode),
    from_local = coalesce(nullif(lower(regexp_replace(p->>'from_local', '[^a-zA-Z0-9.-]', '', 'g')), ''), from_local),
    reply_to = app.norm_email(p->>'reply_to'),
    test_email = app.norm_email(p->>'test_email'),
    cap_per_month = coalesce((p->>'cap_per_month')::int, cap_per_month),
    control_pct = least(50, greatest(0, coalesce((p->>'control_pct')::int, control_pct))),
    footer = nullif(trim(p->>'footer'), ''),
    updated_at = now()
  where org_id = p_org;
end $$;

-- add or remove an address on the email unsubscribe list by hand
create or replace function public.email_suppress(p_org uuid, p_email text, p_on boolean, p_reason text default 'admin') returns void
language plpgsql security definer set search_path = public, app as $$
declare e text := app.norm_email(p_email);
begin
  if not (p_org = any (app.email_editor_org_ids() || app.va_org_ids())) then raise exception 'not allowed'; end if;
  if e is null then raise exception 'that email address doesn''t look right'; end if;
  if p_on then insert into email_suppression (org_id, email, reason, source) values (p_org, e, coalesce(p_reason, 'admin'), 'ops') on conflict do nothing;
  else
    if not is_org_admin(p_org) then raise exception 'only an admin takes someone off the list'; end if;
    delete from email_suppression where org_id = p_org and email = e;
  end if;
end $$;

-- the unsubscribe link (anyone with the link; it only ever adds the address to that business's list)
create or replace function public.email_unsubscribe(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare r email_sends; b text;
begin
  select * into r from email_sends where token = p_token;
  if r.id is null then return jsonb_build_object('ok', false); end if;
  insert into email_suppression (org_id, email, reason, source) values (r.org_id, r.email, 'unsubscribed', 'link') on conflict do nothing;
  update email_sends set unsubscribed_at = coalesce(unsubscribed_at, now()) where id = r.id;
  select coalesce(mb.name, o.name) into b from orgs o left join email_campaigns ec on ec.id = r.campaign_id
    left join mkt_brands mb on mb.id = ec.brand_id where o.id = r.org_id;
  return jsonb_build_object('ok', true, 'business', b, 'email', regexp_replace(r.email, '^(.).*(@.*)$', '\1…\2'));
end $$;

-- what the sign-up page shows: the business, its brands and its shops
create or replace function public.email_signup_info(p_slug text) returns jsonb
language sql stable security definer set search_path = public, app as $$
  select jsonb_build_object('org', o.name,
    'brands', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'logo', b.logo_png, 'colours', b.colours) order by b.created_at)
                          from mkt_brands b where b.org_id = o.id and b.active and b.logo_png is not null), '[]'),
    'stores', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name)
                          from stores s where s.org_id = o.id and s.active and s.channel = 'retail'), '[]'))
    from orgs o where o.slug = lower(p_slug) and exists (select 1 from email_settings es where es.org_id = o.id)
$$;

-- someone signs up: saved as pending and a confirm email is queued (double opt-in keeps fake sign-ups out)
create or replace function public.email_signup(p_slug text, p_brand uuid, p_email text, p_first_name text, p_mobile text, p_store uuid, p_source text, p_consent text)
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare o uuid; e text := app.norm_email(p_email); ct email_contacts;
begin
  select id into o from orgs where slug = lower(p_slug);
  if o is null or not exists (select 1 from email_settings where org_id = o) then return jsonb_build_object('ok', false, 'error', 'unknown business'); end if;
  if e is null then return jsonb_build_object('ok', false, 'error', 'That email address doesn''t look right.'); end if;
  if (select count(*) from email_contacts where org_id = o and created_at > now() - interval '1 hour') > 200 then
    return jsonb_build_object('ok', false, 'error', 'Too many sign-ups right now, please try again later.'); end if;
  insert into email_contacts (org_id, brand_id, email, first_name, mobile, store_id, source, consent_text)
  values (o, (select id from mkt_brands where id = p_brand and org_id = o), e, nullif(trim(left(p_first_name, 60)), ''),
          au_mobile(p_mobile), (select id from stores where id = p_store and org_id = o),
          case when p_source in ('signup','counter','website') then p_source else 'signup' end, left(p_consent, 300))
  on conflict (org_id, email) do update set first_name = coalesce(excluded.first_name, email_contacts.first_name),
       mobile = coalesce(excluded.mobile, email_contacts.mobile), store_id = coalesce(excluded.store_id, email_contacts.store_id),
       brand_id = coalesce(excluded.brand_id, email_contacts.brand_id), consent_text = excluded.consent_text
  returning * into ct;
  -- one confirm email per address per 10 minutes
  if not exists (select 1 from email_sends where org_id = o and email = e and category = 'confirm' and created_at > now() - interval '10 minutes') then
    insert into email_sends (org_id, contact_id, store_id, email, vars, category, is_marketing, status, scheduled_for)
    values (o, ct.id, ct.store_id, e, jsonb_build_object('first_name', ct.first_name, 'confirm_token', ct.confirm_token, 'brand_id', ct.brand_id),
            'confirm', false, 'queued', now());
  end if;
  return jsonb_build_object('ok', true, 'already', ct.status = 'confirmed');
end $$;

-- the confirm link: confirmed, matched to a customer by email or mobile, and off the unsubscribe list
create or replace function public.email_confirm(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare ct email_contacts; cid uuid; b text;
begin
  select * into ct from email_contacts where confirm_token = p_token;
  if ct.id is null then return jsonb_build_object('ok', false); end if;
  select c.id into cid from customers c where c.org_id = ct.org_id and not c.is_commercial
     and (app.norm_email(c.email) = ct.email or (ct.mobile is not null and au_mobile(c.mobile) = ct.mobile))
   order by (app.norm_email(c.email) = ct.email) desc, c.last_order desc nulls last limit 1;
  update email_contacts set status = 'confirmed', confirmed_at = coalesce(confirmed_at, now()), customer_id = coalesce(customer_id, cid) where id = ct.id;
  delete from email_suppression where org_id = ct.org_id and email = ct.email and reason = 'unsubscribed';
  select coalesce(mb.name, o.name) into b from orgs o left join mkt_brands mb on mb.id = ct.brand_id where o.id = ct.org_id;
  return jsonb_build_object('ok', true, 'business', b);
end $$;

-- results per campaign against the hold-back: orders in the 14 days after the send date
create or replace function public.email_results(p_org uuid) returns jsonb
language sql stable security definer set search_path = public, app as $$
  select coalesce(jsonb_agg(r order by r.created_at desc), '[]') from (
    select c.id, c.name, c.kind, c.status, c.created_at, c.starts_on, c.subject,
      count(*) filter (where s.status in ('sent','delivered','bounced')) sent,
      count(*) filter (where s.status = 'delivered') delivered,
      count(*) filter (where s.opened_at is not null) opened,
      count(*) filter (where s.clicked_at is not null) clicked,
      count(*) filter (where s.bounced_at is not null) bounced,
      count(*) filter (where s.unsubscribed_at is not null or s.complained_at is not null) unsubscribed,
      count(*) filter (where s.status = 'queued') waiting,
      count(*) filter (where s.is_control) held,
      count(*) filter (where s.status in ('sent','delivered') and o.n > 0) sent_buyers,
      coalesce(sum(o.sales) filter (where s.status in ('sent','delivered')), 0) sent_sales,
      count(*) filter (where s.is_control and o.n > 0) held_buyers,
      coalesce(sum(o.sales) filter (where s.is_control), 0) held_sales,
      max(s.scheduled_for) send_at
    from email_campaigns c join email_sends s on s.campaign_id = c.id and s.category in ('campaign','announcement')
    left join lateral (select count(*) n, sum(co.sales) sales from customer_orders co
                        where co.customer_id = s.customer_id and co.order_date > (s.scheduled_for at time zone 'Australia/Melbourne')::date
                          and co.order_date <= (s.scheduled_for at time zone 'Australia/Melbourne')::date + 14) o on s.customer_id is not null
    where c.org_id = p_org and (p_org = any (app.reader_org_ids()) or p_org = any (app.workroom_org_ids()))
    group by c.id) r
$$;

revoke all on function public.email_campaign_save(uuid, uuid, jsonb), public.email_campaign_preview(uuid, jsonb, text, boolean),
  public.email_campaign_approve(uuid), public.email_campaign_cancel(uuid), public.email_send_test(uuid, text),
  public.email_settings_save(uuid, jsonb), public.email_suppress(uuid, text, boolean, text), public.email_results(uuid) from anon, public;
grant execute on function public.email_campaign_save(uuid, uuid, jsonb), public.email_campaign_preview(uuid, jsonb, text, boolean),
  public.email_campaign_approve(uuid), public.email_campaign_cancel(uuid), public.email_send_test(uuid, text),
  public.email_settings_save(uuid, jsonb), public.email_suppress(uuid, text, boolean, text), public.email_results(uuid) to authenticated;
grant execute on function public.email_unsubscribe(uuid), public.email_signup_info(text),
  public.email_signup(text, uuid, text, text, text, uuid, text, text), public.email_confirm(uuid) to anon, authenticated;

-- MDC starts switched off, sending as news@hangr.au; Dr Drapes and MDC logos as PNG on ops.hangr.au
insert into email_settings (org_id, footer)
select id, 'Master Dry Cleaners · (03) 9399 4700 · masterdrycleaners.com.au' from orgs where slug = 'master' on conflict do nothing;
update mkt_brands set logo_png = 'https://ops.hangr.au/email/brands/mdc.png' where name = 'Master Dry Cleaners' and logo_png is null;
update mkt_brands set logo_png = 'https://ops.hangr.au/email/brands/drdrapes.png' where name = 'Dr Drapes Curtain Clinic' and logo_png is null;

-- send every 5 minutes, like SMS
select cron.unschedule('hangr-email-send') where exists (select 1 from cron.job where jobname = 'hangr-email-send');
select cron.schedule('hangr-email-send', '*/5 * * * *', $c$
  select net.http_post(
    url := 'https://pswvmkrtnantiwjoexyq.supabase.co/functions/v1/email-send',
    headers := jsonb_build_object('Content-Type','application/json','x-hangr-cron',(select value from public.internal_secrets where key='cron')),
    body := '{}'::jsonb, timeout_milliseconds := 60000)
$c$);

-- (applied as 0102b) the VA has keyed a sign-up into My Clean POS; a brand's own reply-to address
create or replace function public.email_contact_keyed(p_id uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public, app as $$
declare o uuid;
begin
  select org_id into o from email_contacts where id = p_id;
  if o is null or not (o = any (app.email_editor_org_ids() || app.va_org_ids())) then raise exception 'not allowed'; end if;
  update email_contacts set keyed_in_pos = p_on where id = p_id;
end $$;
create or replace function public.email_brand_reply_to(p_brand uuid, p_email text) returns void
language plpgsql security definer set search_path = public, app as $$
declare o uuid;
begin
  select org_id into o from mkt_brands where id = p_brand;
  if o is null or not is_org_admin(o) then raise exception 'admins only'; end if;
  update mkt_brands set reply_to = app.norm_email(p_email) where id = p_brand;
end $$;
revoke all on function public.email_contact_keyed(uuid, boolean), public.email_brand_reply_to(uuid, text) from anon, public;
grant execute on function public.email_contact_keyed(uuid, boolean), public.email_brand_reply_to(uuid, text) to authenticated;
-- a business's admins see its brands on the Email screens (MDC's client view is off)
drop policy if exists mkt_brands_email_read on public.mkt_brands;
create policy mkt_brands_email_read on public.mkt_brands for select using (org_id = any ((select app.email_editor_org_ids())::uuid[]));
