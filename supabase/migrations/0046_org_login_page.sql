-- ops.hangr.au/<slug>: each business gets its own sign-in page. Anyone may look up a business's display name by its slug (nothing else).
update orgs set slug = 'master' where name = 'Master Dry Cleaners';
create unique index if not exists orgs_slug_key on orgs (lower(slug));
create or replace function public.org_login_info(p_slug text) returns table (name text, slug text)
language sql stable security definer set search_path = public as $$
  select o.name, o.slug from orgs o where lower(o.slug) = lower(trim(p_slug)) limit 1 $$;
revoke all on function public.org_login_info(text) from public;
grant execute on function public.org_login_info(text) to anon, authenticated;
