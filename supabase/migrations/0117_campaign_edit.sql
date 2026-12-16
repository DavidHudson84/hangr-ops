-- 0117: edit a draft one-off SMS campaign.
-- Until now a draft could only be approved or cancelled. campaign_update changes a draft's name, message,
-- type (marketing or announcement) and audience, then rebuilds its recipient list from scratch.
-- Only drafts: once approved, texts are queued and the campaign can only be cancelled.
-- The recipient loop moves out of build_campaign into app.fill_campaign so create and edit share it.

create or replace function app.fill_campaign(p_camp uuid)
returns int language plpgsql security definer set search_path = public, app as $$
declare c campaigns; s sms_settings; a record; v text; n int := 0;
        lim int; ann boolean; at timestamptz;
begin
  select * into c from campaigns where id = p_camp;
  select * into s from sms_settings where org_id = c.org_id;
  lim := coalesce((c.segment->>'limit')::int, 100000);
  ann := coalesce((c.segment->>'announcement')::boolean, false);
  at := app.next_slot(greatest(now(), coalesce((c.starts_on::timestamp + time '10:00') at time zone 'Australia/Melbourne', now())));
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

create or replace function app.build_campaign(p_org uuid, p_name text, p_filters jsonb, p_body text, p_by uuid,
  p_starts date default null, p_program uuid default null)
returns uuid language plpgsql security definer set search_path = public, app as $$
declare camp uuid; ann boolean := coalesce((p_filters->>'announcement')::boolean, false);
begin
  insert into campaigns(org_id, kind, name, status, body, segment, created_by, starts_on, program_id)
  values (p_org, case when ann then 'announcement' else 'custom' end, p_name, 'draft', p_body, p_filters, p_by, p_starts, p_program)
  returning id into camp;
  perform app.fill_campaign(camp);
  return camp;
end $$;

create or replace function public.campaign_update(p_campaign uuid, p_name text, p_filters jsonb, p_body text)
returns int language plpgsql security definer set search_path = public, app as $$
declare c campaigns; ann boolean := coalesce((p_filters->>'announcement')::boolean, false);
begin
  select * into c from campaigns where id = p_campaign;
  if c.id is null or not is_org_admin(c.org_id) then raise exception 'admins only'; end if;
  if c.kind not in ('custom', 'announcement') then raise exception 'only one-off campaigns can be edited here'; end if;
  if c.status <> 'draft' then raise exception 'only drafts can be changed (this one is %)', c.status; end if;
  if coalesce(trim(p_name), '') = '' or coalesce(trim(p_body), '') = '' then raise exception 'give it a name and a message'; end if;
  delete from sms_sends where campaign_id = c.id and status in ('pending', 'held');
  update campaigns set name = trim(p_name), body = trim(p_body), segment = p_filters,
         kind = case when ann then 'announcement' else 'custom' end
   where id = c.id;
  return app.fill_campaign(c.id);
end $$;

revoke all on function public.campaign_update(uuid, text, jsonb, text) from public, anon;
grant execute on function public.campaign_update(uuid, text, jsonb, text) to authenticated;
revoke all on function app.fill_campaign(uuid) from public, anon, authenticated;
