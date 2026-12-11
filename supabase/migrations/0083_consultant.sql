-- Hangr Consultant moves in from its own project (hangr-consultant, cntwhojxperdrrufpokl)
-- on Sat 12 Dec 2026 (single login step 4). Its own schema so nothing clashes with Ops
-- (Ops also has a public.memberships). The browser never reads these tables: every read
-- and write goes through the consultant-* Edge Functions (service role), which filter by
-- role. Tenant isolation: one business per login, enforced here and in the functions.
create schema if not exists consultant;
grant usage on schema consultant to authenticated, service_role;

create table if not exists consultant.businesses (
  id uuid primary key default gen_random_uuid(),
  name text,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());

create table if not exists consultant.memberships (
  user_id uuid not null references auth.users(id) on delete cascade,
  business_id uuid not null references consultant.businesses(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner','admin','manager','staff')),
  created_at timestamptz not null default now(),
  primary key (user_id, business_id));
create unique index if not exists memberships_one_business_per_user on consultant.memberships (user_id);
create index if not exists memberships_business on consultant.memberships (business_id);

alter table consultant.businesses enable row level security;
alter table consultant.memberships enable row level security;
revoke all on consultant.businesses, consultant.memberships from anon, authenticated, public;
grant select on consultant.memberships to authenticated;
drop policy if exists own_memberships_select on consultant.memberships;
create policy own_memberships_select on consultant.memberships for select to authenticated
  using (user_id = (select auth.uid()));
grant all on consultant.businesses, consultant.memberships to service_role;

-- Settings for the functions (email sender, origins). The Resend key is Ops' own (same hangr.au domain).
create table if not exists consultant.settings (
  id int primary key default 1 check (id = 1),
  email_from text not null default 'Hangr <noreply@hangr.au>',
  allowed_origin text not null default 'https://hangr.au',
  app_signin_url text not null default 'https://hangr.au/app/',
  trial_inbox text not null default 'david@hudsongroup.com.au',
  allow_customer_send boolean not null default false,
  live boolean not null default false);   -- set at the switch; shows Consultant in the app switcher
insert into consultant.settings (id) values (1) on conflict do nothing;
alter table consultant.settings enable row level security;
revoke all on consultant.settings from anon, authenticated, public;

create or replace function consultant.touch_updated_at() returns trigger language plpgsql
  set search_path = '' as $$ begin new.updated_at = now(); return new; end $$;
drop trigger if exists trg_businesses_touch on consultant.businesses;
create trigger trg_businesses_touch before update on consultant.businesses
  for each row execute function consultant.touch_updated_at();

-- Everything the functions need that isn't a table: the AI key, email settings. Service role only.
create or replace function consultant.config() returns jsonb language sql stable security definer
  set search_path = '' as $$
  select jsonb_build_object(
    'anthropic_key', (select decrypted_secret from vault.decrypted_secrets where name = 'anthropic_api_key' limit 1),
    'resend_key', (select resend_key from app.report_settings limit 1),
    'email_from', s.email_from, 'allowed_origin', s.allowed_origin, 'app_signin_url', s.app_signin_url,
    'trial_inbox', s.trial_inbox, 'allow_customer_send', s.allow_customer_send)
  from consultant.settings s where s.id = 1 $$;
revoke execute on function consultant.config() from public, anon, authenticated;
grant execute on function consultant.config() to service_role;

-- Called with the person's own token. Owners, admins and managers need the authenticator
-- code (David, 11 Dec 2026: they see HR, claims and money); staff don't.
create or replace function consultant.my_access() returns jsonb language sql stable security definer
  set search_path = '' as $$
  select coalesce((select jsonb_build_object('business_id', m.business_id, 'role', m.role,
      'mfa_ok', app.mfa_ok(), 'mfa_needed', m.role in ('owner','admin','manager') and not app.mfa_ok())
    from consultant.memberships m where m.user_id = auth.uid()), '{"business_id":null}'::jsonb) $$;
revoke execute on function consultant.my_access() from public, anon;
grant execute on function consultant.my_access() to authenticated, service_role;

-- Same as before the move, minus the stray sign-up business (sign-ups are closed in Hangr).
create or replace function consultant.attach_invited_user(p_user uuid, p_business uuid, p_role text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into consultant.memberships (user_id, business_id, role) values (p_user, p_business, p_role)
  on conflict (user_id) do update set business_id = excluded.business_id, role = excluded.role;
end $$;
revoke execute on function consultant.attach_invited_user(uuid, uuid, text) from public, anon, authenticated;
grant execute on function consultant.attach_invited_user(uuid, uuid, text) to service_role;

-- App switcher: Consultant joins the list once it's live here.
create or replace function public.my_hangr_apps()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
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
  ) x;
$$;
revoke execute on function public.my_hangr_apps() from public, anon;
grant execute on function public.my_hangr_apps() to authenticated;
