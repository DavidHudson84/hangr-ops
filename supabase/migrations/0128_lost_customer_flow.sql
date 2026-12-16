-- 17 Dec 2026: Lost customer flow, replacing My Clean POS's "Lost customer Order Date is 90 days old for
-- 4 Month Range" campaign (25c a text, a long emoji message, sent at 90/120/150 days, no hold-back).
-- Analysis (outputs/sms-lost-customers in AIOS, 17 Dec 2026): the POS campaign showed no clear uplift.
-- Here: one plain single-SMS text per lapse, the first day a retail customer is 90+ days since their last
-- order (14-day grace for upload lag, cap and offer-pause days), $10 off a $30+ order for 30 days
-- (staff key the POS discount "$10 off for SMS"), 10% held back as usual, results counted over 30 days.
-- Created switched OFF (draft). Switch on in Marketing > Flows only after the POS campaign is turned off,
-- or customers get both.

insert into sms_templates (org_id, key, category, name, body, active, no_holdback)
select id, 'lost_customer', 'lost', 'Lost customer (90 days)',
       'Hi {first_name}, David from Master Dry Cleaners. Missed you{at_store}! $10 off your next $30+ order, show this text by {ends}.',
       true, false
  from orgs where slug = 'master'
on conflict (org_id, key) do nothing;

insert into campaigns (org_id, kind, name, status, template_key, notes)
select id, 'flow', 'lost', 'draft', 'lost_customer',
       'Retail customers the first time they reach 90 days since their last order: one text, $10 off a $30+ order for 30 days. Once per lapse. Replaces the My Clean POS lost customer campaign: turn that off before switching this on.'
  from orgs o where slug = 'master'
   and not exists (select 1 from campaigns c where c.org_id = o.id and c.kind = 'flow' and c.name = 'lost');

update sms_settings set attribution_days = attribution_days || '{"lost": 30}'::jsonb
 where not attribution_days ? 'lost';

create or replace function public.run_flows(p_org uuid, p_dry boolean default false)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'app'
as $function$
declare o orgs; s sms_settings; asof date; slot timestamptz := app.next_slot(); r record; res jsonb := '{}'; n int; v text;
begin
  select * into o from orgs where id = p_org; select * into s from sms_settings where org_id = p_org;
  asof := o.orders_as_of;
  if asof is null or asof < current_date - 10 then
    res := jsonb_build_object('skipped', 'order data is older than 10 days (latest ' || coalesce(asof::text,'none') || '); upload Customer Orders first');
    insert into flow_runs(org_id, result) values (p_org, res); return res;
  end if;

  -- onboarding (second-visit) flow
  if app.flow_on(p_org, 'onboarding') then
    n := 0;
    for r in
      select c.id, step.key from customers c join stores st on st.id = c.store_id and st.channel = 'retail'
      cross join lateral (
        select k.key from (values ('01_welcome',1,false),('02_drdrapes_intro',7,false),('03_service_list',28,true)) k(key, d, only_once)
         where asof - c.first_order between k.d and k.d + 7
           and (not k.only_once or c.order_count = 1)
           and not exists (select 1 from sms_sends x where x.customer_id = c.id and x.template_key = k.key)
         order by k.d desc limit 1) step
      where c.org_id = p_org and not c.is_commercial and c.first_order >= asof - 36 and (s.onboarding_from is null or c.first_order >= s.onboarding_from)
        and not exists (select 1 from sms_sends x where x.customer_id = c.id and x.category = 'onboarding' and x.created_at > now() - interval '20 hours')
    loop
      if not p_dry then v := app.queue_sms(p_org, r.id, r.key, null, 'onboarding', true, null, slot, jsonb_build_object('ends', to_char(current_date + 30, 'FMDD Mon'))); end if; n := n + 1;
    end loop;
    res := res || jsonb_build_object('onboarding', n);
  end if;

  if app.flow_on(p_org, 'lapsing') then
    n := 0;
    for r in
      select c.id from customers c join stores st on st.id = c.store_id and st.channel = 'retail'
       where c.org_id = p_org and not c.is_commercial and c.order_count >= 3 and c.last_order > c.first_order
         and (asof - c.last_order) < 90  -- the lost customer flow takes over from 90 days
         and (asof - c.last_order) >= 1.5 * (c.last_order - c.first_order)::numeric / (c.order_count - 1)
         and (asof - c.last_order) >= 21
         and not exists (select 1 from sms_sends x where x.customer_id = c.id and x.template_key = 'lapsing_nudge' and x.created_at > now() - interval '90 days')
         and app.marketing_count(c.id, slot) < s.marketing_cap_per_month
         and not app.near_offer(c.id, slot, s.flow_pause_days)
    loop
      if not p_dry then v := app.queue_sms(p_org, r.id, 'lapsing_nudge', null, 'retention', true, null, slot); end if; n := n + 1;
    end loop;
    res := res || jsonb_build_object('lapsing', n);
  end if;

  -- lost customer: one text the first time a retail customer reaches 90 days, $10 off a $30+ order.
  -- A held-back (control) row counts as sent, so control customers stay held for that lapse.
  if app.flow_on(p_org, 'lost') then
    n := 0;
    for r in
      select c.id, st.name store_name from customers c join stores st on st.id = c.store_id and st.channel = 'retail'
       where c.org_id = p_org and not c.is_commercial
         and (asof - c.last_order) between 90 and 104
         and not exists (select 1 from sms_sends x where x.customer_id = c.id and x.template_key = 'lost_customer' and x.created_at::date > c.last_order)
         and app.marketing_count(c.id, slot) < s.marketing_cap_per_month
         and not app.near_offer(c.id, slot, s.flow_pause_days)
    loop
      if not p_dry then v := app.queue_sms(p_org, r.id, 'lost_customer', null, 'lost', true, null, slot,
                          jsonb_build_object('ends', to_char(current_date + 30, 'FMDD Mon'),
                                             'at_store', case when r.store_name = 'Route' then '' else ' at ' || r.store_name end)); end if;
      n := n + 1;
    end loop;
    res := res || jsonb_build_object('lost', n);
  end if;

  if app.flow_on(p_org, 'winback') then
    n := 0;
    for r in
      select c.id from customers c join stores st on st.id = c.store_id and st.channel = 'retail'
       where c.org_id = p_org and not c.is_commercial and (asof - c.last_order) between 180 and 365
         and not exists (select 1 from sms_sends x where x.customer_id = c.id and x.template_key = 'winback_lapsed' and x.created_at > now() - interval '180 days')
         and app.marketing_count(c.id, slot) < s.marketing_cap_per_month
         and not app.near_offer(c.id, slot, s.flow_pause_days)
       limit 300   -- spread the backlog: at most 300 a day
    loop
      if not p_dry then v := app.queue_sms(p_org, r.id, 'winback_lapsed', null, 'retention', true, null, slot, jsonb_build_object('ends', to_char(current_date + 30, 'FMDD Mon'))); end if; n := n + 1;
    end loop;
    res := res || jsonb_build_object('winback', n);
  end if;

  if app.flow_on(p_org, 'uncollected') then
    n := 0;
    for r in
      select distinct on (co.customer_id) co.customer_id, co.order_date from customer_orders co join customers c on c.id = co.customer_id
       where co.org_id = p_org and co.status = 'Ready' and co.picked_up_date is null and co.order_date <= asof - 14 and co.order_date >= asof - 120
         and not exists (select 1 from sms_sends x where x.customer_id = co.customer_id and x.template_key = 'uncollected' and x.created_at > now() - interval '30 days')
       order by co.customer_id, co.order_date
    loop
      if not p_dry then v := app.queue_sms(p_org, r.customer_id, 'uncollected', null, 'service', false, null, slot,
                          jsonb_build_object('ready_date', to_char(r.order_date, 'FMDD Mon')), false); end if; n := n + 1;
    end loop;
    res := res || jsonb_build_object('uncollected', n);
  end if;

  if app.flow_on(p_org, 'review') and extract(dow from (now() at time zone 'Australia/Melbourne')) = s.review_weekday then
    -- once a week: a random handful per store of good customers (2+ visits in the last 60 days), asked at most once a year
    n := 0;
    for r in
      select id, google_review_url from (
        select c.id, st.google_review_url, row_number() over (partition by c.store_id order by random()) rn
          from customers c join stores st on st.id = c.store_id and st.channel = 'retail' and st.google_review_url is not null
         where c.org_id = p_org and not c.is_commercial
           and (select count(distinct co.order_date) from customer_orders co where co.customer_id = c.id and co.order_date > asof - 60) >= 2
           and not exists (select 1 from sms_sends x where x.customer_id = c.id and x.template_key = 'review_request' and x.created_at > now() - interval '365 days')
      ) z where rn <= s.review_per_store_week
    loop
      if not p_dry then v := app.queue_sms(p_org, r.id, 'review_request', null, 'review', false, null, slot,
                          jsonb_build_object('review_url', r.google_review_url), false); end if; n := n + 1;
    end loop;
    res := res || jsonb_build_object('review', n);
  end if;

  res := res || jsonb_build_object('as_of', asof, 'dry_run', p_dry);
  if not p_dry then insert into flow_runs(org_id, result) values (p_org, res); end if;
  return res;
end $function$;
