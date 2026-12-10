-- 0075: Training. How-to guides for staff, per business (org), with screenshots in a private bucket
-- and a "I've read this" tick per person. Every role can read the live guides of their own business;
-- admins see drafts and who has read what. First guide: the Route web app (Ryan Quinlan, Dec 2026).

-- every org the signed-in person belongs to, any role (platform owner: all orgs)
create or replace function app.member_org_ids() returns uuid[]
language sql stable security definer set search_path = public, app as $$
  select case when is_platform_admin() then (select coalesce(array_agg(id), '{}') from orgs)
              when app.mfa_ok() then (select coalesce(array_agg(distinct org_id), '{}') from memberships where user_id = auth.uid())
              else '{}' end $$;
grant execute on function app.member_org_ids() to authenticated;

create table if not exists public.training_guides (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  slug text not null,
  title text not null,
  summary text,
  area text not null default 'General',         -- groups guides on the Training page
  audience text[] not null default '{}',        -- who it's for, shown as chips: Counter, Drivers, Office ...
  minutes int,                                  -- rough reading time
  author text,
  body jsonb not null default '{"sections": []}',
  status text not null default 'draft' check (status in ('draft', 'live')),
  sort int not null default 100,
  updated_at timestamptz not null default now(),
  unique (org_id, slug));
alter table public.training_guides enable row level security;
create policy member_read on public.training_guides for select to authenticated
  using (org_id = any ((select app.member_org_ids())::uuid[])
         and (status = 'live' or org_id = any ((select app.admin_org_ids())::uuid[])));
create policy admin_write on public.training_guides for all to authenticated
  using (org_id = any ((select app.admin_org_ids())::uuid[]))
  with check (org_id = any ((select app.admin_org_ids())::uuid[]));

create table if not exists public.training_reads (
  guide_id uuid not null references training_guides(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  email text default (auth.jwt() ->> 'email'),
  read_at timestamptz not null default now(),
  primary key (guide_id, user_id));
alter table public.training_reads enable row level security;
create policy own_or_admin_read on public.training_reads for select to authenticated
  using (user_id = (select auth.uid())
         or guide_id in (select id from training_guides where org_id = any ((select app.admin_org_ids())::uuid[])));
create policy own_write on public.training_reads for insert to authenticated
  with check (user_id = (select auth.uid()) and guide_id in (select id from training_guides));
create policy own_delete on public.training_reads for delete to authenticated using (user_id = (select auth.uid()));

-- screenshots: private bucket, path <org_id>/<guide slug>/<file>
insert into storage.buckets (id, name, public) values ('training', 'training', false) on conflict (id) do nothing;
create policy training_member_read on storage.objects for select to authenticated
  using (bucket_id = 'training' and (storage.foldername(name))[1] = any ((select app.member_org_ids())::text[]));
create policy training_admin_write on storage.objects for all to authenticated
  using (bucket_id = 'training' and (storage.foldername(name))[1] = any ((select app.admin_org_ids())::text[]))
  with check (bucket_id = 'training' and (storage.foldername(name))[1] = any ((select app.admin_org_ids())::text[]));

-- loader (scripts/hangr_ops) publishes guide text with the loader key; images go through Edge Function training-upload
create or replace function public.training_guide_put(p_key text, p_org uuid, p_guide jsonb) returns uuid
language plpgsql security definer set search_path = public, app as $$
declare v_id uuid;
begin
  perform app.check_upload(p_org, p_key);
  insert into training_guides (org_id, slug, title, summary, area, audience, minutes, author, body, status, sort, updated_at)
  values (p_org, p_guide->>'slug', p_guide->>'title', p_guide->>'summary', coalesce(p_guide->>'area', 'General'),
          coalesce(array(select jsonb_array_elements_text(p_guide->'audience')), '{}'), (p_guide->>'minutes')::int,
          p_guide->>'author', p_guide->'body', coalesce(p_guide->>'status', 'draft'), coalesce((p_guide->>'sort')::int, 100), now())
  on conflict (org_id, slug) do update set title = excluded.title, summary = excluded.summary, area = excluded.area,
    audience = excluded.audience, minutes = excluded.minutes, author = excluded.author, body = excluded.body,
    status = excluded.status, sort = excluded.sort, updated_at = now()
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.training_guide_put(text, uuid, jsonb) from public;
grant execute on function public.training_guide_put(text, uuid, jsonb) to anon, authenticated;

-- lets the training-upload Edge Function check the loader key (raises if wrong)
create or replace function public.training_key_ok(p_key text, p_org uuid) returns boolean
language plpgsql security definer set search_path = public, app as $$
begin perform app.check_upload(p_org, p_key); return true; end $$;
revoke all on function public.training_key_ok(text, uuid) from public, anon, authenticated;
grant execute on function public.training_key_ok(text, uuid) to service_role;
