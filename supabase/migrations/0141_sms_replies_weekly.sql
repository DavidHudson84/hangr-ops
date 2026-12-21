-- Weekly summary of customer replies to our texts (David, 21 Dec 2026).
-- One Mon-Sun Melbourne week: texts sent, replies, opt-outs and replies still open, by message
-- (one-off campaign name, or flow) and by store, plus the week's replies still waiting.
-- Read with the loader key by scripts/hangr_ops/sms_replies_weekly.py, which emails David and Huward.

create or replace function public.sms_replies_weekly(p_org uuid, p_week_end date default null, p_key text default null)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'app' as $$
declare we date; t0 timestamptz; t1 timestamptz; res jsonb;
begin
  if p_key is not null then perform app.check_upload(p_org, p_key);
  elsif not (is_org_reader(p_org) or is_platform_admin()) then raise exception 'admins only'; end if;
  -- default: the last finished Mon-Sun week in Melbourne
  we := coalesce(p_week_end, (now() at time zone 'Australia/Melbourne')::date - extract(isodow from (now() at time zone 'Australia/Melbourne'))::int);
  t0 := (we - 6)::timestamp at time zone 'Australia/Melbourne';
  t1 := (we + 1)::timestamp at time zone 'Australia/Melbourne';

  with lab as (
    select s.id, s.store_id,
      coalesce(c.name, case s.template_key
        when '01_welcome' then 'Welcome (new customer)'
        when '02_drdrapes_intro' then 'Dr Drapes intro (new customer)'
        when 'lost_customer' then 'Lost customer ($10 off at 90 days)'
        when 'lapsing_nudge' then 'Lapsing nudge'
        when 'winback_lapsed' then 'Win-back (180 days)'
        when 'review_request' then 'Google review ask'
        when 'review_thanks' then 'Review thank-you'
        else null end,
        case s.category when 'direct' then 'Direct texts' when 'test' then 'Test texts' when 'loyalty' then '$200 draw / free order'
          else initcap(replace(coalesce(s.template_key, s.category), '_', ' ')) end) label
    from sms_sends s left join campaigns c on c.id = s.campaign_id
    where s.org_id = p_org),
  sent as (
    select l.label, l.store_id, count(*) n
    from sms_sends s join lab l on l.id = s.id
    where s.org_id = p_org and s.sent_at >= t0 and s.sent_at < t1 and not s.is_control
    group by 1, 2),
  rep as (
    select coalesce(l.label, 'Not matched to one of our texts') label, coalesce(r.store_id, l.store_id) store_id,
      r.kind, r.status
    from sms_replies r left join lab l on l.id = r.last_send_id
    where r.org_id = p_org and r.received_at >= t0 and r.received_at < t1),
  keys as (select label, store_id from sent union select label, store_id from rep),
  base as (
    select k.label, k.store_id,
      coalesce((select n from sent s where s.label = k.label and s.store_id is not distinct from k.store_id), 0) sent,
      (select count(*) from rep r where r.label = k.label and r.store_id is not distinct from k.store_id and r.kind = 'reply') replies,
      (select count(*) from rep r where r.label = k.label and r.store_id is not distinct from k.store_id and r.kind = 'stop') stops,
      (select count(*) from rep r where r.label = k.label and r.store_id is not distinct from k.store_id and r.kind = 'reply' and r.status = 'open') open
    from keys k),
  by_msg as (
    select label, sum(sent)::int sent, sum(replies)::int replies, sum(stops)::int stops, sum(open)::int open
    from base group by 1),
  by_store as (
    select coalesce(st.name, 'No store') store, sum(b.sent)::int sent, sum(b.replies)::int replies, sum(b.stops)::int stops, sum(b.open)::int open
    from base b left join stores st on st.id = b.store_id group by 1),
  waiting as (
    select r.received_at, coalesce(cu.full_name, 'Unknown customer') customer, coalesce(st.name, '') store, r.body,
      coalesce(l.label, '') label
    from sms_replies r left join customers cu on cu.id = r.customer_id left join stores st on st.id = r.store_id
    left join lab l on l.id = r.last_send_id
    where r.org_id = p_org and r.kind = 'reply' and r.status = 'open' and r.received_at < t1
    order by r.received_at limit 40),
  to_david as (
    select r.received_at, coalesce(cu.full_name, 'Unknown customer') customer, coalesce(st.name, '') store, r.body, r.note
    from sms_replies r left join customers cu on cu.id = r.customer_id left join stores st on st.id = r.store_id
    where r.org_id = p_org and r.kind = 'reply' and r.status = 'done' and r.received_at >= t0 and r.received_at < t1
      and r.note ilike '%david%'
    order by r.received_at limit 40)
  select jsonb_build_object(
    'week_end', we, 'week_start', we - 6,
    'totals', (select jsonb_build_object('sent', coalesce(sum(sent), 0), 'replies', coalesce(sum(replies), 0),
                 'stops', coalesce(sum(stops), 0), 'open', coalesce(sum(open), 0)) from by_msg),
    'open_now', (select count(*) from sms_replies where org_id = p_org and kind = 'reply' and status = 'open'),
    'by_message', coalesce((select jsonb_agg(to_jsonb(m) order by m.sent desc, m.replies desc) from by_msg m), '[]'),
    'by_store', coalesce((select jsonb_agg(to_jsonb(s) order by s.sent desc, s.replies desc) from by_store s), '[]'),
    'waiting', coalesce((select jsonb_agg(to_jsonb(w)) from waiting w), '[]'),
    'sent_to_david', coalesce((select jsonb_agg(to_jsonb(d)) from to_david d), '[]'))
  into res;
  return res;
end $$;

-- anon may call it: without the loader key it refuses (is_org_reader is false for anon).
grant execute on function public.sms_replies_weekly(uuid, date, text) to anon, authenticated, service_role;
