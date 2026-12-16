-- 17 Dec 2026: win-back flow reworked after the return-timing analysis (AIOS outputs/sms-lost-customers):
-- lapsed customers drift back at a smooth rate with no response to the POS's 90/120/150-day reminders, so
-- instead of repeats: one $10 text at 90 days (lost, 0128) and one bigger offer at 180 days (this).
-- Win-back is now ONE text per lapse, the first time a retail customer with 2+ visits reaches 180 days
-- (14-day grace), 25% off dry cleaning for 30 days, category 'winback' (attribution 30 days), 10% held back.
-- Stays OFF (draft). Before switching on: add a POS discount for it (e.g. "25% off win-back SMS").

update sms_templates set category = 'winback', name = 'Win-back (180 days, 2+ visits)',
       body = 'Hi {first_name}, David from Master Dry Cleaners. We miss you{at_store}! 25% off your next dry clean, show this text by {ends}.'
 where key = 'winback_lapsed';

update campaigns set notes = 'Retail customers with 2+ visits, the first time they reach 180 days since their last order: one text, 25% off their next dry clean for 30 days. Once per lapse. Needs a POS discount (e.g. "25% off win-back SMS") set up before switching on.'
 where kind = 'flow' and name = 'winback';

update sms_settings set attribution_days = attribution_days || '{"winback": 30}'::jsonb;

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

  -- win-back: one text the first time a customer with 2+ visits reaches 180 days, 25% off dry cleaning for 30 days.
  -- One-visit customers are left out (worth ~$150 a year if they return; most never do). Control rows count as sent.
  if app.flow_on(p_org, 'winback') then
    n := 0;
    for r in
      select c.id, st.name store_name from customers c join stores st on st.id = c.store_id and st.channel = 'retail'
       where c.org_id = p_org and not c.is_commercial and c.order_count >= 2
         and (asof - c.last_order) between 180 and 194
         and not exists (select 1 from sms_sends x where x.customer_id = c.id and x.template_key = 'winback_lapsed' and x.created_at::date > c.last_order)
         and app.marketing_count(c.id, slot) < s.marketing_cap_per_month
         and not app.near_offer(c.id, slot, s.flow_pause_days)
    loop
      if not p_dry then v := app.queue_sms(p_org, r.id, 'winback_lapsed', null, 'winback', true, null, slot,
                          jsonb_build_object('ends', to_char(current_date + 30, 'FMDD Mon'),
                                             'at_store', case when r.store_name = 'Route' then '' else ' at ' || r.store_name end)); end if;
      n := n + 1;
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
