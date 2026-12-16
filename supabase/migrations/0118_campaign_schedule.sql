-- 0118: schedule a one-off SMS campaign for a chosen date and time of day.
-- Before this a campaign went at the next 10am send slot (or 10am on campaigns.starts_on).
-- campaigns.send_time (Melbourne time) sets the time of day; starts_on still sets the date (blank = today).
-- No send_time keeps the old 10am slot behaviour, so offers and yearly campaigns are unchanged.
-- The time must sit inside the sending window (sms_settings.quiet_start to quiet_end, 9am-7pm for MDC).

alter table public.campaigns add column if not exists send_time time;

-- when a campaign's texts should go
create or replace function app.campaign_send_at(p_starts date, p_time time)
returns timestamptz language sql stable set search_path = public, app as $$
  select case when p_time is null
    then app.next_slot(greatest(now(), coalesce((p_starts::timestamp + time '10:00') at time zone 'Australia/Melbourne', now())))
    else greatest(now(), (coalesce(p_starts, (now() at time zone 'Australia/Melbourne')::date)::timestamp + p_time) at time zone 'Australia/Melbourne')
  end
$$;

create or replace function public.campaign_schedule(p_campaign uuid, p_date date, p_time time)
returns timestamptz language plpgsql security definer set search_path = public, app as $$
declare c campaigns; s sms_settings; today date := (now() at time zone 'Australia/Melbourne')::date;
begin
  select * into c from campaigns where id = p_campaign;
  if c.id is null or not is_org_admin(c.org_id) then raise exception 'admins only'; end if;
  if c.status <> 'draft' then raise exception 'only drafts can be rescheduled (this one is %)', c.status; end if;
  if p_date is not null and p_date < today then raise exception 'that date has passed'; end if;
  select * into s from sms_settings where org_id = c.org_id;
  if p_time is not null and (p_time < s.quiet_start or p_time >= s.quiet_end) then
    raise exception 'texts can only go between % and %', to_char(s.quiet_start, 'FMHH12:MIam'), to_char(s.quiet_end, 'FMHH12:MIam');
  end if;
  if p_date = today and p_time is not null and (today::timestamp + p_time) at time zone 'Australia/Melbourne' < now() then
    raise exception 'that time has already passed today';
  end if;
  update campaigns set starts_on = p_date, send_time = p_time where id = c.id;
  return app.campaign_send_at(p_date, p_time);
end $$;
revoke all on function public.campaign_schedule(uuid, date, time) from public, anon;
grant execute on function public.campaign_schedule(uuid, date, time) to authenticated;

create or replace function public.campaign_approve(p_campaign uuid)
returns integer language plpgsql security definer set search_path = public, app as $$
declare c campaigns; n int;
begin
  select * into c from campaigns where id = p_campaign;
  if not is_org_admin(c.org_id) then raise exception 'admins only'; end if;
  if c.status <> 'draft' then raise exception 'campaign is %', c.status; end if;
  update sms_sends set status = 'queued', scheduled_for = app.campaign_send_at(c.starts_on, c.send_time)
   where campaign_id = p_campaign and status = 'pending';
  get diagnostics n = row_count;
  update campaigns set status = 'approved', approved_by = auth.uid(), approved_at = now() where id = p_campaign;
  return n;
end $$;

-- the monthly marketing cap is judged at the campaign's own send time
create or replace function app.fill_campaign(p_camp uuid)
returns int language plpgsql security definer set search_path = public, app as $$
declare c campaigns; s sms_settings; a record; v text; n int := 0;
        lim int; ann boolean; at timestamptz;
begin
  select * into c from campaigns where id = p_camp;
  select * into s from sms_settings where org_id = c.org_id;
  lim := coalesce((c.segment->>'limit')::int, 100000);
  ann := coalesce((c.segment->>'announcement')::boolean, false);
  at := app.campaign_send_at(c.starts_on, c.send_time);
  for a in select * from app.audience(c.org_id, c.segment) order by random() loop
    exit when n >= lim;
    if not ann then
      if app.marketing_count(a.customer_id, at) >= s.marketing_cap_per_month then continue; end if;
      if c.program_id is not null and app.near_offer(a.customer_id, at, s.flow_pause_days) then continue; end if;
    end if;
    v := app.queue_sms(c.org_id, a.customer_id, null, c.body, case when ann then 'announcement' else 'campaign' end, not ann, c.id, null,
      jsonb_build_object('code', public.referral_code(a.customer_id),
        'review_url', coalesce((select st.google_review_url from customers cu join stores st on st.id = cu.store_id where cu.id = a.customer_id), '')),
      case when ann then false end, 'pending');
    n := n + 1;
  end loop;
  if c.segment->>'service_tag' is not null and not ann then
    update sms_sends set service_group = c.segment->>'service_tag' where campaign_id = c.id;
  end if;
  return n;
end $$;
