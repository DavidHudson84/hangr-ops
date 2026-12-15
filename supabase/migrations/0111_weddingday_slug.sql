-- WeddingDay follow-up (16 Dec 2026): wd_home also returns the business slug (for the booking link),
-- and MDC's links point at the GitHub Pages address until the weddingday.hangr.au CNAME is added in GoDaddy.
-- When it is: update wd.settings set public_url = 'https://weddingday.hangr.au/' where org_id = (select id from public.orgs where slug = 'master');
create or replace function public.wd_home(p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare m record; s wd.settings;
begin
  select * into m from wd.me(p_token);
  select * into s from wd.settings where org_id = m.org_id;
  return jsonb_build_object(
    'me', jsonb_build_object('id', m.person_id, 'name', m.name, 'role', m.role, 'via', m.via,
       'org', coalesce(s.business_name, (select name from public.orgs where id = m.org_id)), 'org_id', m.org_id),
    'slug', (select slug from public.orgs where id = m.org_id),
    'stores', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name), '[]') from public.stores
                where org_id = m.org_id and active and channel = 'retail'),
    'services', (select coalesce(jsonb_agg(to_jsonb(x) order by x.is_extra, x.sort, x.name), '[]') from wd.services x where x.org_id = m.org_id and x.active),
    'terms', s.terms, 'terms_approved', s.terms_approved, 'public_url', s.public_url,
    'templates', (select coalesce(jsonb_agg(jsonb_build_object('key', key, 'label', label, 'approved', approved)), '[]') from wd.templates where org_id = m.org_id),
    'new_bookings', (select count(*) from wd.bookings where org_id = m.org_id and status = 'new'));
end $$;

update wd.settings set public_url = 'https://davidhudson84.github.io/hangr-weddingday/'
 where org_id = (select id from public.orgs where slug = 'master') and public_url = 'https://weddingday.hangr.au/';
