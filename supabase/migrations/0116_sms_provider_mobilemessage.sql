-- 0116: Mobile Message as a second SMS provider (David, 16 Dec 2026).
-- provider picks who sends (sms-send); Twilio stays the default until it is switched.
-- old_numbers keeps numbers we used to send from, so replies to texts sent from them
-- still land on the Replies page after from_number moves to the Mobile Message number.
-- provider_balance is the Mobile Message credit balance, refreshed by sms-send.
alter table public.sms_settings
  add column if not exists provider text not null default 'twilio',
  add column if not exists old_numbers text[] not null default '{}',
  add column if not exists provider_balance numeric,
  add column if not exists provider_balance_at timestamptz;

do $$ begin
  alter table public.sms_settings add constraint sms_settings_provider_chk check (provider in ('twilio', 'mobilemessage'));
exception when duplicate_object then null; end $$;

create or replace function public.sms_inbound_record(p_to text, p_from text, p_body text, p_sid text, p_kind text)
returns int language plpgsql security definer set search_path to 'public', 'app' as $$
declare s record; lst record; cid uuid; sid uuid; n int := 0;
begin
  for s in select org_id from sms_settings where from_number = p_to or p_to = any(old_numbers) loop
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

-- Mobile Message delivery receipts move a text from 'sent' to 'delivered'; customer_fixups
-- counted only 'sent' as a later good text, so count both.
do $$ declare d text; begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'customer_fixups';
  if d is not null and position('y.status = ''sent''' in d) > 0 then
    execute replace(d, 'y.status = ''sent''', 'y.status in (''sent'',''delivered'')');
  end if;
end $$;
