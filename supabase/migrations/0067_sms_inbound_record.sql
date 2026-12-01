-- 0067 (1 Dec 2026): called by the sms-inbound edge function (service role only): store a reply against the
-- org(s) sending from p_to, matched to the customer we last texted on that number (else by mobile).
create or replace function public.sms_inbound_record(p_to text, p_from text, p_body text, p_sid text, p_kind text)
returns int language plpgsql security definer set search_path to 'public', 'app' as $$
declare s record; lst record; cid uuid; sid uuid; n int := 0;
begin
  for s in select org_id from sms_settings where from_number = p_to loop
    select x.id, x.customer_id, x.store_id into lst from sms_sends x
     where x.org_id = s.org_id and x.mobile = p_from and x.status in ('sent','delivered') order by x.sent_at desc nulls last limit 1;
    cid := lst.customer_id; sid := lst.store_id;
    if cid is null then
      select c.id, c.store_id into cid, sid from customers c where c.org_id = s.org_id and au_mobile(c.mobile) = p_from
       order by c.last_order desc nulls last limit 1;
    end if;
    if p_kind = 'stop' then
      update sms_sends set status = 'suppressed', error = 'opted out' where org_id = s.org_id and mobile = p_from and status = 'queued';
    end if;
    insert into sms_replies(org_id, from_mobile, body, customer_id, store_id, last_send_id, kind, status, provider_sid, note)
    values (s.org_id, p_from, left(p_body, 2000), cid, sid, lst.id, p_kind, case when p_kind = 'reply' then 'open' else 'done' end,
            case when n = 0 then p_sid else p_sid || '-' || n end,
            case p_kind when 'stop' then 'Opted out automatically' when 'start' then 'Opted back in automatically' end)
    on conflict (provider_sid) do nothing;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.sms_inbound_record(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.sms_inbound_record(text, text, text, text, text) to service_role;
