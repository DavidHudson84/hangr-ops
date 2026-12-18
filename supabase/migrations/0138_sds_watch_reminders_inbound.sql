-- 0138 SDS library: monthly supplier check, supplier reminders and sds@hangr.au (plan Steps 7, 7b, 7c).
-- Reminders start OFF (sds.settings.reminders_mode); test sends go to settings.test_to only; nothing reaches a supplier
-- until David switches to live after reading outputs/hangr-platform/sds-library/supplier-letter.md (AIOS).

alter table sds.settings add column if not exists test_to text;          -- set by SQL, never in the repo
alter table sds.settings add column if not exists ack_on boolean not null default true;

-- Things from sds@hangr.au or the supplier check that need David: unknown sender, new product, not newer, a reply.
create table if not exists sds.inbox_items (
  id uuid primary key default gen_random_uuid(),
  inbound_id uuid references sds.inbound_mail(id) on delete set null,
  kind text not null check (kind in ('unmatched','new_product','not_newer','reply')),
  supplier_id uuid references sds.suppliers(id),
  product_id uuid references sds.products(id),
  file_path text, file_name text, sha256 text,
  extracted jsonb,
  note text,
  status text not null default 'pending' check (status in ('pending','done','ignored')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());
alter table sds.inbox_items enable row level security;
grant all on sds.inbox_items to service_role;
drop trigger if exists inbox_items_touch on sds.inbox_items;
create trigger inbox_items_touch before update on sds.inbox_items for each row execute function sds.touch();

-- ── Lookups for the Edge Function (service role) ─────────────────────────────────────────────────
create or replace function public.sds_lookup()
returns jsonb language plpgsql stable security definer set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service role only'; end if;
  return jsonb_build_object(
    'settings', (select to_jsonb(s) from sds.settings s),
    'suppliers', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'slug', s.slug, 'name', s.name,
        'email_domains', s.email_domains, 'contact_name', s.contact_name, 'request_email', s.request_email,
        'products', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'aliases', p.aliases,
            'issued', v.issued, 'sha256', v.sha256)) from sds.products p left join sds.versions v on v.id = p.current_version_id
          where p.supplier_id = s.id and p.status <> 'withdrawn'), '[]'::jsonb))) from sds.suppliers s), '[]'::jsonb));
end $$;

create or replace function public.sds_inbound_log(p jsonb)
returns jsonb language plpgsql security definer set search_path to 'sds', 'public', 'pg_temp' as $$
declare v_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service role only'; end if;
  if p ? 'id' then
    update sds.inbound_mail set supplier_id = coalesce(nullif(p->>'supplier_id', '')::uuid, supplier_id),
      attachments = coalesce((p->>'attachments')::int, attachments), outcome = coalesce(p->>'outcome', outcome),
      detail = coalesce(p->'detail', detail) where id = (p->>'id')::uuid;
    return jsonb_build_object('id', p->>'id');
  end if;
  insert into sds.inbound_mail (from_email, subject, message_id, in_reply_to, received_at)
  values (p->>'from_email', left(p->>'subject', 300), p->>'message_id', p->>'in_reply_to', coalesce((p->>'received_at')::timestamptz, now()))
  on conflict (message_id) do nothing returning id into v_id;
  return jsonb_build_object('id', v_id, 'duplicate', v_id is null);
end $$;

create or replace function public.sds_inbox_add(p jsonb)
returns uuid language plpgsql security definer set search_path to 'sds', 'public', 'pg_temp' as $$
declare v_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service role only'; end if;
  insert into sds.inbox_items (inbound_id, kind, supplier_id, product_id, file_path, file_name, sha256, extracted, note)
  values (nullif(p->>'inbound_id', '')::uuid, p->>'kind', nullif(p->>'supplier_id', '')::uuid, nullif(p->>'product_id', '')::uuid,
          p->>'file_path', p->>'file_name', p->>'sha256', p->'extracted', left(p->>'note', 4000))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.sds_inbox_get(p_id uuid) returns jsonb language plpgsql stable security definer
  set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service role only'; end if;
  return (select to_jsonb(i) || jsonb_build_object('supplier_slug', s.slug) from sds.inbox_items i
    left join sds.suppliers s on s.id = i.supplier_id where i.id = p_id);
end $$;

create or replace function public.sds_inbox_set(p_id uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if not sds.can_admin() then raise exception 'Hangr only'; end if;
  if p_status not in ('done', 'ignored') then raise exception 'done or ignored'; end if;
  update sds.inbox_items set status = p_status, note = concat_ws(E'\n', note, nullif(trim(p_note), '')) where id = p_id;
end $$;

-- A supplier says nothing has changed: restart the five-year clock on each product's current sheet.
create or replace function public.sds_work_no_change(p_supplier uuid, p_products uuid[], p_item uuid default null)
returns int language plpgsql security definer set search_path to 'sds', 'public', 'pg_temp' as $$
declare v_n int;
begin
  if not sds.can_admin() then raise exception 'Hangr only'; end if;
  update sds.versions v set reviewed_confirmed_on = current_date
    from sds.products p where p.current_version_id = v.id and p.id = any(p_products) and p.supplier_id = p_supplier;
  get diagnostics v_n = row_count;
  update sds.supplier_requests set status = 'replied_no_change'
   where supplier_id = p_supplier and status = 'sent' and product_ids && p_products;
  if p_item is not null then update sds.inbox_items set status = 'done' where id = p_item; end if;
  return v_n;
end $$;

-- ── Monthly supplier check (hangr-workers sds/watch.py, worker key) ───────────────────────────────
create or replace function public.sds_watch_targets(p_key text)
returns jsonb language plpgsql stable security definer set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if not public.mkt_worker_check(p_key) then raise exception 'worker key not valid'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'slug', s.slug, 'name', s.name, 'adapter', s.adapter,
      'page', s.sds_page_url,
      'products', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'aliases', p.aliases, 'sha256', v.sha256))
         from sds.products p left join sds.versions v on v.id = p.current_version_id
         where p.supplier_id = s.id and p.status <> 'withdrawn'), '[]'::jsonb),
      'seen', coalesce((select jsonb_object_agg(f.url, jsonb_build_object('last_modified', f.last_modified, 'bytes', f.bytes, 'sha256', f.sha256))
         from (select distinct on (url) url, last_modified, bytes, sha256 from sds.watch_findings
               where supplier_id = s.id order by url, run_at desc) f), '{}'::jsonb)))
    from sds.suppliers s where s.watch = 'adapter' and s.adapter is not null and s.sds_page_url is not null), '[]'::jsonb);
end $$;

create or replace function public.sds_watch_record(p_key text, p jsonb)
returns void language plpgsql security definer set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if not public.mkt_worker_check(p_key) then raise exception 'worker key not valid'; end if;
  insert into sds.watch_findings (supplier_id, url, title, found_version, found_issued, sha256, bytes, last_modified, product_id, status)
  select (p->>'supplier_id')::uuid, x->>'url', x->>'title', x->>'version', nullif(x->>'issued', '')::date, x->>'sha256',
         nullif(x->>'bytes', '')::int, x->>'last_modified', nullif(x->>'product_id', '')::uuid, x->>'status'
  from jsonb_array_elements(p->'findings') x;
  update sds.suppliers set last_checked_at = now() where id = (p->>'supplier_id')::uuid;
end $$;

-- ── Renewal reminders (decision 14) ───────────────────────────────────────────────────────────────
-- Per supplier: products to ask about now (due or missing, asked fewer than max_rounds times since the current sheet,
-- supplier not emailed within gap_days) and products to escalate to David (asked max_rounds times, not yet escalated).
create or replace function public.sds_reminders_plan(p_supplier uuid default null, p_force boolean default false)
returns jsonb language plpgsql stable security definer set search_path to 'sds', 'public', 'pg_temp' as $$
declare st sds.settings%rowtype;
begin
  if not sds.can_admin() then raise exception 'Hangr only'; end if;
  select * into st from sds.settings;
  return coalesce((
    with due as (
      select d.*, (select v.created_at from sds.versions v where v.id = d.version_id) since from sds.renewal_due() d),
    asked as (
      select due.*, s.reminders_on, s.request_email, s.contact_name, s.watch,
        (select count(*) from sds.supplier_requests r where r.supplier_id = due.supplier_id and r.status in ('sent','replied_no_change')
           and due.product_id = any(r.product_ids) and r.sent_at > coalesce(due.since, '-infinity')) rounds,
        (select max(r.sent_at) from sds.supplier_requests r where r.supplier_id = due.supplier_id and r.status = 'sent'
           and due.product_id = any(r.product_ids) and r.sent_at > coalesce(due.since, '-infinity')) last_asked,
        exists (select 1 from sds.supplier_requests r where r.supplier_id = due.supplier_id and r.status = 'escalated'
           and due.product_id = any(r.product_ids) and r.sent_at > coalesce(due.since, '-infinity')) escalated,
        (select max(r.sent_at) from sds.supplier_requests r where r.supplier_id = due.supplier_id and r.status = 'sent') supplier_last
      from due join sds.suppliers s on s.id = due.supplier_id
      where (p_supplier is null or due.supplier_id = p_supplier))
    select jsonb_agg(x order by x->>'supplier') from (
      select jsonb_build_object('supplier_id', supplier_id, 'supplier', supplier, 'to', request_email, 'contact', contact_name,
        'reminders_on', bool_and(reminders_on), 'last_sent', max(supplier_last),
        'can_send', bool_and(reminders_on) and max(request_email) is not null
                    and (p_force or max(supplier_last) is null or max(supplier_last) < now() - make_interval(days => st.gap_days)),
        'ask', coalesce(jsonb_agg(jsonb_build_object('product_id', product_id, 'product', product, 'version', version,
                 'issued', issued, 'reason', reason, 'round', rounds + 1, 'last_asked', last_asked) order by product)
                 filter (where rounds < st.max_rounds), '[]'::jsonb),
        'escalate', coalesce(jsonb_agg(jsonb_build_object('product_id', product_id, 'product', product, 'reason', reason,
                 'last_asked', last_asked) order by product) filter (where rounds >= st.max_rounds and not escalated), '[]'::jsonb)) x
      from asked group by supplier_id, supplier, request_email, contact_name) t), '[]'::jsonb);
end $$;

create or replace function public.sds_reminder_log(p jsonb)
returns uuid language plpgsql security definer set search_path to 'sds', 'public', 'pg_temp' as $$
declare v_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service role only'; end if;
  insert into sds.supplier_requests (supplier_id, product_ids, round, to_email, resend_id, status, note)
  values ((p->>'supplier_id')::uuid, array(select jsonb_array_elements_text(p->'product_ids'))::uuid[],
          coalesce((p->>'round')::int, 1), p->>'to_email', p->>'resend_id', coalesce(p->>'status', 'sent'), p->>'note')
  returning id into v_id;
  return v_id;
end $$;

-- ── Workroom extras ───────────────────────────────────────────────────────────────────────────────
create or replace function public.sds_work_extra()
returns jsonb language plpgsql stable security definer set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if not sds.can_admin() then raise exception 'Hangr only'; end if;
  return jsonb_build_object(
    'settings', (select jsonb_build_object('reminders_mode', reminders_mode, 'test_to', test_to, 'ack_on', ack_on,
        'gap_days', gap_days, 'max_rounds', max_rounds, 'due_months', due_months) from sds.settings),
    'inbox', coalesce((select jsonb_agg(to_jsonb(i) || jsonb_build_object('supplier', s.name, 'product', p.name,
        'from_email', m.from_email, 'subject', m.subject, 'received_at', m.received_at,
        'open_request', (select jsonb_build_object('sent_at', r.sent_at, 'product_ids', r.product_ids,
            'products', (select jsonb_agg(pp.name) from sds.products pp where pp.id = any(r.product_ids)))
          from sds.supplier_requests r where r.supplier_id = i.supplier_id and r.status = 'sent' order by r.sent_at desc limit 1))
        order by i.created_at)
      from sds.inbox_items i left join sds.suppliers s on s.id = i.supplier_id left join sds.products p on p.id = i.product_id
      left join sds.inbound_mail m on m.id = i.inbound_id where i.status = 'pending'), '[]'::jsonb),
    'mail', coalesce((select jsonb_agg(to_jsonb(m) - 'detail' || jsonb_build_object('supplier', s.name) order by m.received_at desc)
      from (select * from sds.inbound_mail order by received_at desc limit 30) m left join sds.suppliers s on s.id = m.supplier_id), '[]'::jsonb),
    'watch', coalesce((select jsonb_agg(jsonb_build_object('supplier', s.name, 'last_checked_at', s.last_checked_at, 'page', s.sds_page_url,
        'adapter', s.adapter,
        'findings', (select jsonb_agg(jsonb_build_object('url', f.url, 'title', f.title, 'status', f.status, 'run_at', f.run_at,
            'product', pr.name) order by f.status, f.title)
          from sds.watch_findings f left join sds.products pr on pr.id = f.product_id
          where f.supplier_id = s.id and f.run_at > coalesce(s.last_checked_at, now()) - interval '1 hour' and f.status <> 'ignored')) order by s.name)
      from sds.suppliers s where s.watch = 'adapter'), '[]'::jsonb));
end $$;

create or replace function public.sds_work_settings_set(p jsonb)
returns void language plpgsql security definer set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if not sds.can_admin() then raise exception 'Hangr only'; end if;
  update sds.settings set
    reminders_mode = coalesce(p->>'reminders_mode', reminders_mode),
    test_to = case when p ? 'test_to' then nullif(trim(p->>'test_to'), '') else test_to end,
    ack_on = coalesce((p->>'ack_on')::boolean, ack_on), updated_at = now();
end $$;

revoke all on function public.sds_lookup(), public.sds_inbound_log(jsonb), public.sds_inbox_add(jsonb), public.sds_inbox_get(uuid),
  public.sds_reminder_log(jsonb) from public, anon, authenticated;
grant execute on function public.sds_lookup(), public.sds_inbound_log(jsonb), public.sds_inbox_add(jsonb), public.sds_inbox_get(uuid),
  public.sds_reminder_log(jsonb) to service_role;
revoke all on function public.sds_inbox_set(uuid, text, text), public.sds_work_no_change(uuid, uuid[], uuid),
  public.sds_reminders_plan(uuid, boolean), public.sds_work_extra(), public.sds_work_settings_set(jsonb),
  public.sds_watch_targets(text), public.sds_watch_record(text, jsonb) from public, anon;
grant execute on function public.sds_inbox_set(uuid, text, text), public.sds_work_no_change(uuid, uuid[], uuid),
  public.sds_reminders_plan(uuid, boolean), public.sds_work_extra(), public.sds_work_settings_set(jsonb) to authenticated, service_role;
-- the worker calls these with the publishable key and its own key (checked inside)
grant execute on function public.sds_watch_targets(text), public.sds_watch_record(text, jsonb) to anon, authenticated, service_role;

-- Chempower publishes its sheets on its website: check it monthly.
update sds.suppliers set watch = 'adapter', adapter = 'chempower',
  sds_page_url = coalesce(sds_page_url, 'https://www.chempower.com.au/sds_sop_library/')
where slug = 'chempower';

-- Weekday reminders at 9am Melbourne (22:00 UTC Sun-Thu = 9am AEDT, 8am AEST). Does nothing while reminders are off.
select cron.unschedule('sds-renewal-reminders') where exists (select 1 from cron.job where jobname = 'sds-renewal-reminders');
select cron.schedule('sds-renewal-reminders', '0 22 * * 0-4', $c$
  select net.http_post(
    url := 'https://pswvmkrtnantiwjoexyq.supabase.co/functions/v1/sds-library',
    headers := jsonb_build_object('Content-Type','application/json','x-hangr-cron',(select value from public.internal_secrets where key='cron')),
    body := '{"action":"reminders_run"}'::jsonb, timeout_milliseconds := 60000)
$c$);
