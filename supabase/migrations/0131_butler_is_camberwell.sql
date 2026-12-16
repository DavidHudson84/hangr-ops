-- 17 Dec 2026: David changed his mind on the same day: the Butler store is "Master Dry Cleaners Camberwell" to
-- customers (180 Camberwell Rd is on the Hawthorn East / Camberwell border; the postal address stays Hawthorn East).
-- Staff still say The Butler. Replaces the 'Hawthorn East' set in 0130; the mechanism is unchanged.

comment on column public.stores.customer_name is 'Name customers see (texts, emails, WeddingDay). Blank = name. The Butler = Camberwell.';

update public.stores set customer_name = 'Camberwell'
 where code = 'butler' and org_id = (select id from public.orgs where slug = 'master');

-- Hangr Marketing brand for MDC: store list and store suburbs
update public.mkt_brands set stores = (select jsonb_agg(case when e->>'name' in ('The Butler','Hawthorn East') then e || '{"name":"Camberwell"}' else e end)
                                         from jsonb_array_elements(stores) e)
 where org_id = (select id from public.orgs where slug = 'master') and name = 'Master Dry Cleaners';
update public.mkt_blog_profiles set home_suburbs = array_replace(home_suburbs, 'Hawthorn East', 'Camberwell'), updated_at = now()
 where brand_id in (select id from public.mkt_brands where org_id = (select id from public.orgs where slug = 'master') and name = 'Master Dry Cleaners');
