-- 0140 SDS library: monthly "updated safety data sheets" email to each business, and an onboarding checklist step
-- (AIOS plan 2026-12-18-hangr-sds-library-build.md, Steps 8 and 11).
-- The email goes on the 2nd of the month (9am Melbourne in summer) to the business's SameDay owners and admins, only
-- when the business has switched it on (sameday.businesses.sds_email, default off) and has updated sheets its staff
-- haven't been told about (sds.notices with seen_at null) that weren't in an earlier email. Sent by Edge Function
-- sds-library (action notices_digest) through Resend from reports@hangr.au.

alter table sameday.businesses
  add column if not exists sds_email boolean not null default false,
  add column if not exists sds_email_last timestamptz;
alter table sds.notices add column if not exists emailed_at timestamptz;

-- Owner/admin of the business (or Hangr) switches the email on or off.
create or replace function sameday.sds_email_set(p_business uuid, p_on boolean)
returns void language plpgsql security definer set search_path to 'sameday', 'sds', 'pg_temp' as $$
begin
  if not (sds.can_admin() or (app.mfa_ok() and exists (select 1 from sameday.admins a where a.user_id = auth.uid()
          and a.business_id = p_business and a.role in ('owner', 'admin')))) then
    raise exception 'Only an owner or admin can change this.';
  end if;
  update sameday.businesses set sds_email = coalesce(p_on, false) where id = p_business;
end $$;
revoke all on function sameday.sds_email_set(uuid, boolean) from public, anon;
grant execute on function sameday.sds_email_set(uuid, boolean) to authenticated;

-- What to send (service role only): one entry per business that is switched on and has something new.
create or replace function public.sds_digest_plan(p_business uuid default null, p_force boolean default false)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x->>'business'), '[]'::jsonb) from (
    select jsonb_build_object('business_id', b.id, 'business', b.name, 'slug', b.slug,
      'to', (select coalesce(jsonb_agg(distinct u.email), '[]') from sameday.admins a join auth.users u on u.id = a.user_id
              where a.business_id = b.id and a.role in ('owner', 'admin') and u.email is not null),
      'notices', (select jsonb_agg(jsonb_build_object('id', n.id, 'product', p.name, 'supplier', s.name, 'version', v.version,
                    'issued', v.issued, 'changes', n.changes, 'risk', n.needs_risk_review, 'at', n.created_at) order by n.created_at)
                  from sds.notices n join sds.products p on p.id = n.product_id join sds.suppliers s on s.id = p.supplier_id
                  left join sds.versions v on v.id = n.to_version_id
                  where n.business_id = b.id and n.seen_at is null and (p_force or n.emailed_at is null))) x
    from sameday.businesses b
    where b.is_active and (p_business is null or b.id = p_business) and (p_force or b.sds_email)
      and exists (select 1 from sds.notices n where n.business_id = b.id and n.seen_at is null and (p_force or n.emailed_at is null))
  ) q
$$;
revoke all on function public.sds_digest_plan(uuid, boolean) from public, anon, authenticated;

create or replace function public.sds_digest_sent(p_business uuid, p_notices uuid[])
returns void language sql security definer set search_path = '' as $$
  update sds.notices set emailed_at = now() where business_id = p_business and id = any(p_notices);
  update sameday.businesses set sds_email_last = now() where id = p_business;
$$;
revoke all on function public.sds_digest_sent(uuid, uuid[]) from public, anon, authenticated;

select cron.unschedule('sds-business-digest') where exists (select 1 from cron.job where jobname = 'sds-business-digest');
select cron.schedule('sds-business-digest', '0 22 1 * *', $c$
  select net.http_post(
    url := 'https://pswvmkrtnantiwjoexyq.supabase.co/functions/v1/sds-library',
    headers := jsonb_build_object('Content-Type','application/json','x-hangr-cron',(select value from public.internal_secrets where key='cron')),
    body := '{"action":"notices_digest"}'::jsonb, timeout_milliseconds := 60000)
$c$);

-- Hangr Marketing client checklist: for a business that also runs SameDay, one more automatic step.
do $$
declare d text; n text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'public' and p.proname = 'mkt_onboarding';
  if position('''chemicals''' in d) > 0 then return; end if;
  n := replace(d, E'\n      )) x',
    E'\n      ) || case when exists (select 1 from sameday_orgs so where so.org_id = o.id) then jsonb_build_array(\n'
    '        jsonb_build_object(''key'', ''chemicals'', ''auto'', true, ''label'', ''Chemical register picked from the Hangr SDS library'',\n'
    '          ''done'', exists (select 1 from sameday.chemicals ch join sameday_orgs so on so.business_id = ch.business_id\n'
    '                          where so.org_id = o.id and ch.is_active and ch.product_id is not null))) else ''[]''::jsonb end) x');
  if n = d then raise exception 'mkt_onboarding layout changed; step not added'; end if;
  execute n;
end $$;
