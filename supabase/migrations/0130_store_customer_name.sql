-- 17 Dec 2026: The Butler is "Master Dry Cleaners Hawthorn East" to customers (no Butler signage any more).
-- Staff still call it The Butler, so stores.name stays as it is for every internal screen and report, and
-- the new stores.customer_name is what customers see: SMS {store} and flow wording, email {store}, the email
-- sign-up page, and WeddingDay (booking page, the bride's page, message fill-ins, the certificate).
-- Blank customer_name = use name.

alter table public.stores add column if not exists customer_name text;
comment on column public.stores.customer_name is 'Name customers see (texts, emails, WeddingDay). Blank = name. The Butler = Hawthorn East.';

update public.stores set customer_name = 'Hawthorn East'
 where code = 'butler' and org_id = (select id from public.orgs where slug = 'master');

do $$
declare
  r record; def text; nd text;
begin
  for r in select * from (values
    ('app.queue_sms(uuid,uuid,text,text,text,boolean,uuid,timestamp with time zone,jsonb,boolean,text)',
       'app.render(p_body, c, st.name, p_extra)', 'app.render(p_body, c, coalesce(st.customer_name, st.name), p_extra)'),
    ('public.email_campaign_approve(uuid)',
       '(select name from stores where id = x.store_id) store_name', '(select coalesce(customer_name, name) from stores where id = x.store_id) store_name'),
    ('public.email_campaign_approve(uuid)',
       '''store'', (select name from stores where id = a.store_id)', '''store'', (select coalesce(customer_name, name) from stores where id = a.store_id)'),
    ('public.email_signup_info(text)',
       '''name'', s.name)', '''name'', coalesce(s.customer_name, s.name))'),
    ('public.wd_booking_info(text)',
       '''name'', st.name)', '''name'', coalesce(st.customer_name, st.name))'),
    ('public.wd_public(text)',
       '''store'', st.name', '''store'', coalesce(st.customer_name, st.name)'),
    ('wd.fill(text,wd.gowns,wd.bookings,wd.settings)',
       '(select name from public.stores where id = coalesce(g.store_id, b.store_id))', '(select coalesce(customer_name, name) from public.stores where id = coalesce(g.store_id, b.store_id))'),
    ('wd.gown_json(wd.gowns)',
       '''store'', (select name from public.stores where id = g.store_id),',
       '''store'', (select name from public.stores where id = g.store_id), ''store_public'', (select coalesce(customer_name, name) from public.stores where id = g.store_id),'),
    ('public.run_flows(uuid,boolean)',
       'select c.id, st.name store_name', 'select c.id, coalesce(st.customer_name, st.name) store_name')
  ) v(fn, old, new)
  loop
    def := pg_get_functiondef(r.fn::regprocedure);
    if position(r.new in def) > 0 then continue; end if;          -- already done
    nd := replace(def, r.old, r.new);
    if nd = def then raise exception 'pattern not found in %: %', r.fn, r.old; end if;
    execute nd;
  end loop;
end $$;
