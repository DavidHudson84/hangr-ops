-- 0095 Hangr Marketing step 3: brand kits and designs.
-- A client can have several brands (MDC has Master Dry Cleaners and Dr Drapes). Logos are kept in the row as
-- data URLs (SVG or PNG, small) so templates and the renderer need no file access.
-- Designs are filled-in templates (design/templates.js). The workroom previews them live; the hangr-workers
-- renderer turns queued ones into PNG and print PDF files in the private marketing bucket.
create table if not exists public.mkt_brands (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  name text not null,
  logo text,            -- data URL, for light backgrounds
  logo_inverse text,    -- data URL, for dark backgrounds
  colours jsonb not null default '{"primary":"#16202E","accent":"#B0894F","ink":"#16202E","paper":"#FFFFFF"}',
  font_head text not null default 'Fraunces',
  font_body text not null default 'Inter',
  tagline text, tone text, photo_rules text, notes text,
  phone text, website text, email text, review_url text,
  stores jsonb not null default '[]',   -- [{name, address, hours}]
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now());
alter table public.mkt_brands enable row level security;
create policy mkt_brands_read on public.mkt_brands for select
  using (org_id = any ((select app.workroom_org_ids())::uuid[]) or org_id = any ((select app.mkt_client_org_ids())::uuid[]));
create policy mkt_brands_work on public.mkt_brands for all
  using (org_id = any ((select app.workroom_org_ids())::uuid[])) with check (org_id = any ((select app.workroom_org_ids())::uuid[]));

create table if not exists public.mkt_designs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  brand_id uuid not null references public.mkt_brands(id) on delete cascade,
  template text not null,
  title text,
  fields jsonb not null default '{}',
  status text not null default 'draft' check (status in ('draft','queued','rendering','done','failed')),
  files jsonb not null default '[]',    -- [{path, name, type}]
  error text,
  item_id uuid references public.mkt_items(id) on delete set null,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  queued_at timestamptz, rendered_at timestamptz);
create index if not exists mkt_designs_org on public.mkt_designs (org_id, created_at desc);
create index if not exists mkt_designs_queue on public.mkt_designs (status) where status in ('queued','rendering');
alter table public.mkt_designs enable row level security;
create policy mkt_designs_work on public.mkt_designs for all
  using (org_id = any ((select app.workroom_org_ids())::uuid[])) with check (org_id = any ((select app.workroom_org_ids())::uuid[]));

-- renderer (hangr-workers, worker key, called through the mkt-design function): take up to 20 jobs.
-- A job stuck in 'rendering' for 30 minutes is handed out again.
create or replace function public.mkt_design_jobs(p_key text)
returns jsonb language plpgsql volatile security definer set search_path = public, app as $$
declare v jsonb;
begin
  if not app.worker_ok(p_key) then raise exception 'worker key not valid'; end if;
  with j as (
    select d.id from mkt_designs d
     where d.status = 'queued' or (d.status = 'rendering' and d.updated_at < now() - interval '30 minutes')
     order by d.queued_at nulls last limit 20 for update skip locked),
  u as (update mkt_designs d set status = 'rendering', updated_at = now(), error = null from j where d.id = j.id returning d.*)
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'org_id', u.org_id, 'template', u.template, 'title', u.title, 'fields', u.fields,
           'brand', to_jsonb(b) - 'notes' - 'created_at' - 'updated_at')), '[]')
    into v from u join mkt_brands b on b.id = u.brand_id;
  return v;
end $$;

create or replace function public.mkt_design_done(p_key text, p_id uuid, p_files jsonb, p_error text default null)
returns void language plpgsql volatile security definer set search_path = public, app as $$
begin
  if not app.worker_ok(p_key) then raise exception 'worker key not valid'; end if;
  update mkt_designs set status = case when p_error is null then 'done' else 'failed' end,
         files = case when p_error is null then coalesce(p_files, '[]') else files end,
         error = p_error, rendered_at = case when p_error is null then now() else rendered_at end, updated_at = now()
   where id = p_id and status = 'rendering';
end $$;
-- only the mkt-design function (service role) calls these; it adds signed upload and photo links
revoke all on function public.mkt_design_jobs(text) from public, anon, authenticated;
revoke all on function public.mkt_design_done(text, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.mkt_design_jobs(text) to service_role;
grant execute on function public.mkt_design_done(text, uuid, jsonb, text) to service_role;

-- lets the mkt-design function check the worker key before it stores any file
create or replace function public.mkt_worker_check(p_key text) returns boolean
language sql stable security definer set search_path = public, app as $$ select app.worker_ok(p_key) $$;
revoke all on function public.mkt_worker_check(text) from public, anon, authenticated;
grant execute on function public.mkt_worker_check(text) to service_role;

-- loads a brand kit from a script (AIOS outputs/hangr-marketing/build/brands.py --load), worker key.
-- Adds the brand if the client has none of that name; otherwise updates it.
create or replace function public.mkt_brand_load(p_key text, p_org uuid, p_brand jsonb) returns uuid
language plpgsql volatile security definer set search_path = public, app as $$
declare v uuid;
begin
  if not app.worker_ok(p_key) then raise exception 'worker key not valid'; end if;
  if not exists (select 1 from org_modules where org_id = p_org and module = 'marketing') then raise exception 'not a marketing client'; end if;
  select id into v from mkt_brands where org_id = p_org and name = p_brand->>'name';
  if v is null then insert into mkt_brands (org_id, name) values (p_org, p_brand->>'name') returning id into v; end if;
  update mkt_brands set logo = p_brand->>'logo', logo_inverse = p_brand->>'logo_inverse', colours = coalesce(p_brand->'colours', colours),
         font_head = coalesce(p_brand->>'font_head', font_head), font_body = coalesce(p_brand->>'font_body', font_body),
         tagline = p_brand->>'tagline', tone = p_brand->>'tone', photo_rules = p_brand->>'photo_rules', notes = p_brand->>'notes',
         phone = p_brand->>'phone', website = p_brand->>'website', email = p_brand->>'email', review_url = p_brand->>'review_url',
         stores = coalesce(p_brand->'stores', '[]'), updated_at = now()
   where id = v;
  return v;
end $$;
revoke all on function public.mkt_brand_load(text, uuid, jsonb) from public;
grant execute on function public.mkt_brand_load(text, uuid, jsonb) to anon, authenticated, service_role;

-- how many designs are waiting (the design.yml Action skips installing the browser when none)
create or replace function public.mkt_design_queued(p_key text) returns int
language plpgsql stable security definer set search_path = public, app as $$
begin
  if not app.worker_ok(p_key) then raise exception 'worker key not valid'; end if;
  return (select count(*) from mkt_designs where status = 'queued' or (status = 'rendering' and updated_at < now() - interval '30 minutes'));
end $$;
revoke all on function public.mkt_design_queued(text) from public;
grant execute on function public.mkt_design_queued(text) to anon, authenticated, service_role;
