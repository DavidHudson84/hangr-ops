-- 0119: how many customers each one-off campaign goes to, for the Campaigns list.
-- Draft: recipients waiting (pending). Approved: queued, sent/delivered, failed or cancelled, and the 10% held back.
create or replace function public.campaign_counts(p_org uuid, p_ids uuid[])
returns table(campaign_id uuid, recipients int, waiting int, sent int, failed int, held int, cancelled int, parts int)
language sql stable security definer set search_path = public, app as $$
  select s.campaign_id,
         count(*) filter (where s.status <> 'cancelled')::int,
         count(*) filter (where s.status in ('pending', 'queued'))::int,
         count(*) filter (where s.status in ('sent', 'delivered'))::int,
         count(*) filter (where s.status in ('failed', 'suppressed'))::int,
         count(*) filter (where s.status = 'held')::int,
         count(*) filter (where s.status = 'cancelled')::int,
         max(app.segments(s.body))::int
    from sms_sends s
   where s.org_id = p_org and s.campaign_id = any (p_ids) and p_org = any ((select app.reader_org_ids())::uuid[])
   group by s.campaign_id
$$;
revoke all on function public.campaign_counts(uuid, uuid[]) from public, anon;
grant execute on function public.campaign_counts(uuid, uuid[]) to authenticated;
