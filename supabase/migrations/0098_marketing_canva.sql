-- 0098 Hangr Marketing step 5: Canva Connect autofill for hero designs (11 Dec 2026; AIOS plans/2026-12-11-hangr-marketing.md).
-- Hangr's own Canva account (one Teams seat) holds brand templates with data fields. Workroom > Canva lists them, fills
-- one with a client's words and photo (POST /v1/autofills), exports PNGs into the marketing bucket and can put the
-- picture on a social post. Everything goes through Edge Function mkt-canva. The Canva integration's client id and
-- secret, and the OAuth tokens, live only in Vault (never a table the browser can read). Workroom only; connecting
-- and the client secret are platform owner only.

create table if not exists public.mkt_canva_templates (
  id text primary key,                         -- Canva brand template id
  title text, thumbnail text, view_url text,
  dataset jsonb not null default '{}',         -- {field: {type: text|image|chart}}
  brand_id uuid references public.mkt_brands(id) on delete set null,   -- which client brand it is for (optional)
  notes text, active boolean not null default true,
  synced_at timestamptz not null default now(), updated_at timestamptz not null default now());
alter table public.mkt_canva_templates enable row level security;
-- Hangr's own template library: any marketing staff login sees it (not tied to one client)
create policy mkt_canva_templates_work on public.mkt_canva_templates for all
  using ((select app.is_marketer())) with check ((select app.is_marketer()));

create table if not exists public.mkt_canva_jobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  brand_id uuid references public.mkt_brands(id) on delete set null,
  template_id text references public.mkt_canva_templates(id) on delete set null,
  title text,
  fields jsonb not null default '{}',           -- {field: text} or {field: {path}} for a photo in the marketing bucket
  status text not null default 'queued' check (status in ('queued','filling','exporting','done','failed')),
  canva_design_id text, edit_url text, view_url text,
  files jsonb not null default '[]',            -- [{path, name, type}] PNGs in marketing/<org>/canva/<id>/
  post_id uuid references public.mkt_social_posts(id) on delete set null,
  error text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create index if not exists mkt_canva_jobs_org on public.mkt_canva_jobs (org_id, created_at desc);
alter table public.mkt_canva_jobs enable row level security;
create policy mkt_canva_jobs_work on public.mkt_canva_jobs for all
  using (org_id = any ((select app.workroom_org_ids())::uuid[])) with check (org_id = any ((select app.workroom_org_ids())::uuid[]));

-- OAuth sign-in in progress (PKCE verifier), service role only
-- connection status for the screen (no secrets): who connected and when
create or replace function public.mkt_canva_status() returns jsonb
language sql stable security definer set search_path = public, vault as $$
  select case when not (select app.is_marketer()) then null else jsonb_build_object(
    'client', exists (select 1 from vault.secrets where name = 'canva_client'),
    'connected', exists (select 1 from vault.secrets where name = 'canva_tokens'),
    'connected_at', (select updated_at from vault.secrets where name = 'canva_tokens'),
    'owner', is_platform_admin()) end $$;
revoke all on function public.mkt_canva_status() from public, anon;
grant execute on function public.mkt_canva_status() to authenticated;

create table if not exists public.mkt_canva_oauth (state text primary key, verifier text not null, user_id uuid, return_to text, created_at timestamptz not null default now());
alter table public.mkt_canva_oauth enable row level security;   -- no policies: only the service role reads it
revoke all on public.mkt_canva_oauth from anon, authenticated;

-- platform owner stores the Canva integration's client id + secret (from the Canva Developer Portal) in Vault
create or replace function public.mkt_canva_set_client(p_client_id text, p_secret text) returns void
language plpgsql security definer set search_path = public, app, vault as $$
declare sid uuid;
begin
  if not (is_platform_admin() and app.mfa_ok()) then raise exception 'Only the platform owner can do this'; end if;
  if coalesce(trim(p_client_id), '') = '' or coalesce(trim(p_secret), '') = '' then raise exception 'Both the client ID and the secret are needed'; end if;
  select id into sid from vault.secrets where name = 'canva_client';
  if sid is null then perform vault.create_secret(jsonb_build_object('id', trim(p_client_id), 'secret', trim(p_secret))::text, 'canva_client', 'Canva Connect integration (Hangr Marketing)');
  else perform vault.update_secret(sid, jsonb_build_object('id', trim(p_client_id), 'secret', trim(p_secret))::text); end if;
end $$;

-- the Edge Function reads and writes the client and tokens (service role only)
create or replace function public.mkt_canva_secrets() returns jsonb
language sql stable security definer set search_path = public, vault as $$
  select jsonb_build_object(
    'client', (select decrypted_secret::jsonb from vault.decrypted_secrets where name = 'canva_client' limit 1),
    'tokens', (select decrypted_secret::jsonb from vault.decrypted_secrets where name = 'canva_tokens' limit 1)) $$;
create or replace function public.mkt_canva_save_tokens(p_tokens jsonb) returns void
language plpgsql security definer set search_path = public, vault as $$
declare sid uuid;
begin
  select id into sid from vault.secrets where name = 'canva_tokens';
  if p_tokens is null then if sid is not null then delete from vault.secrets where id = sid; end if; return; end if;
  if sid is null then perform vault.create_secret(p_tokens::text, 'canva_tokens', 'Canva OAuth tokens (Hangr Marketing)');
  else perform vault.update_secret(sid, p_tokens::text); end if;
end $$;

revoke all on function public.mkt_canva_set_client(text, text) from public, anon;
grant execute on function public.mkt_canva_set_client(text, text) to authenticated;
revoke all on function public.mkt_canva_secrets(), public.mkt_canva_save_tokens(jsonb) from public, anon, authenticated;
grant execute on function public.mkt_canva_secrets(), public.mkt_canva_save_tokens(jsonb) to service_role;
