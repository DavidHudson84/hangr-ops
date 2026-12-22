-- 0144 (22 Dec 2026): Hangr Replies (replies.hangr.au). Text back to customers who reply to our texts.
-- Typed answers live in reply_answers, NOT sms_sends, so marketing results, caps and flows never count them.
-- Every table is closed to the browser; everything goes through the rp_* functions (login + authenticator code).
-- A number can only be texted if it has already texted us, and never once it is on sms_suppression.

create table if not exists public.reply_access (
  org_id uuid not null references public.orgs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  added_by uuid, added_at timestamptz not null default now(),
  primary key (org_id, user_id));
create table if not exists public.reply_threads (
  org_id uuid not null references public.orgs(id) on delete cascade,
  mobile text not null,
  assigned_to uuid references auth.users(id) on delete set null,
  viewing_by uuid, viewing_at timestamptz,
  primary key (org_id, mobile));
create table if not exists public.reply_answers (
  id uuid primary key,
  org_id uuid not null references public.orgs(id) on delete cascade,
  mobile text not null,
  body text not null,
  sent_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  status text not null default 'sending' check (status in ('sending','sent','delivered','failed')),
  provider_sid text, cost numeric, error text);
create index if not exists reply_answers_thread on public.reply_answers(org_id, mobile, created_at);
create index if not exists reply_answers_sid on public.reply_answers(provider_sid);
create table if not exists public.reply_quick (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  title text not null, body text not null, sort int not null default 100,
  live boolean not null default false,
  updated_at timestamptz not null default now());
create table if not exists public.push_subs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  app text not null default 'replies',
  endpoint text not null unique, p256dh text not null, auth text not null,
  device text, created_at timestamptz not null default now(), last_ok_at timestamptz);
create index if not exists sms_replies_mobile on public.sms_replies(org_id, from_mobile, received_at desc);
create index if not exists sms_sends_mobile on public.sms_sends(org_id, mobile, sent_at desc);

do $$ declare t text; begin
  foreach t in array array['reply_access','reply_threads','reply_answers','reply_quick','push_subs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop; end $$;

-- access: owner, org admin, VA, or ticked "can answer replies" while still a member of the business
create or replace function app.can_reply(p_org uuid) returns boolean
language sql stable security definer set search_path to 'public','app' as $$
  select app.can_run_draw(p_org) or (app.mfa_ok() and exists (
    select 1 from reply_access a join memberships m on m.user_id = a.user_id and m.org_id = a.org_id
     where a.org_id = p_org and a.user_id = auth.uid())) $$;

create or replace function app.need_reply(p_org uuid) returns void
language plpgsql stable security definer set search_path to 'public','app' as $$
begin if not coalesce(app.can_reply(p_org), false) then raise exception 'This login can''t answer replies. Ask David.' using errcode = '42501'; end if; end $$;

-- everyone who can answer for a business
create or replace function app.reply_users(p_org uuid) returns table(user_id uuid, name text, fixed boolean)
language sql stable security definer set search_path to 'public','app' as $$
  select u.id, coalesce(
      (select p.full_name from person_logins l join people p on p.id = l.person_id where l.system = 'ops_user' and l.external_id = u.id::text and l.org_id = p_org limit 1),
      (select m.full_name from memberships m where m.user_id = u.id and m.org_id = p_org and m.full_name is not null limit 1),
      split_part(u.email, '@', 1)),
    bool_or(x.fixed)
  from (select user_id, true fixed from platform_admins
        union all select m.user_id, true from memberships m where m.org_id = p_org and m.role in ('org_admin','va')
        union all select a.user_id, false from reply_access a join memberships m on m.user_id = a.user_id and m.org_id = a.org_id where a.org_id = p_org) x
  join auth.users u on u.id = x.user_id group by u.id, u.email $$;

create or replace function app.reply_name(p_user uuid, p_org uuid) returns text
language sql stable security definer set search_path to 'public','app' as $$
  select coalesce((select name from app.reply_users(p_org) where user_id = p_user),
    (select m.full_name from memberships m where m.user_id = p_user and m.org_id = p_org limit 1),
    (select split_part(email,'@',1) from auth.users where id = p_user)) $$;

create or replace function public.rp_home() returns jsonb
language plpgsql stable security definer set search_path to 'public','app' as $$
declare res jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '28000'; end if;
  if not app.mfa_ok() then raise exception 'mfa_required' using errcode = '28000'; end if;
  select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'admin', is_org_admin(o.id),
      'me', app.reply_name(auth.uid(), o.id),
      'number', s.from_number, 'cost', s.cost_per_sms, 'mode', s.mode) order by o.name) into res
    from orgs o join sms_settings s on s.org_id = o.id where app.can_reply(o.id);
  if res is null then raise exception 'This login can''t answer replies. Ask David.' using errcode = '42501'; end if;
  return jsonb_build_object('user_id', auth.uid(), 'orgs', res);
end $$;

create or replace function public.rp_inbox(p_org uuid, p_box text default 'waiting', p_q text default null) returns jsonb
language plpgsql stable security definer set search_path to 'public','app' as $$
declare res jsonb; q text := nullif(trim(p_q), ''); qd text := regexp_replace(regexp_replace(coalesce(p_q,''), '\D', '', 'g'), '^0', '');
begin
  perform app.need_reply(p_org);
  with t as (
    select r.from_mobile mobile, max(r.received_at) last_at,
      min(r.received_at) filter (where r.status = 'open') since, count(*) filter (where r.status = 'open') n_open
    from sms_replies r where r.org_id = p_org and r.kind = 'reply' group by 1),
  x as (
    select t.*, th.assigned_to, l.body, l.note, l.handled_by, c.full_name customer, s.name store,
      case when th.viewing_at > now() - interval '60 seconds' and th.viewing_by <> auth.uid() then app.reply_name(th.viewing_by, p_org) end viewing
    from t left join reply_threads th on th.org_id = p_org and th.mobile = t.mobile
    left join lateral (select * from sms_replies r where r.org_id = p_org and r.from_mobile = t.mobile and r.kind = 'reply' order by r.received_at desc limit 1) l on true
    left join lateral (select r.customer_id, r.store_id from sms_replies r where r.org_id = p_org and r.from_mobile = t.mobile and r.customer_id is not null order by r.received_at desc limit 1) k on true
    left join customers c on c.id = k.customer_id left join stores s on s.id = coalesce(k.store_id, c.store_id)),
  f as (
    select * from x where
      case when q is not null then customer ilike '%' || q || '%' or (length(qd) >= 3 and mobile like '%' || qd || '%')
           when p_box = 'mine' then n_open > 0 and assigned_to = auth.uid()
           when p_box = 'done' then n_open = 0
           else n_open > 0 end
    order by case when p_box in ('waiting','mine') and q is null then since end asc nulls last, last_at desc limit 150)
  select jsonb_build_object(
    'waiting', (select count(*) from x where n_open > 0),
    'mine', (select count(*) from x where n_open > 0 and assigned_to = auth.uid()),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('mobile', mobile, 'customer', customer, 'store', store, 'body', left(body, 160),
        'last_at', last_at, 'since', since, 'n', n_open, 'viewing', viewing, 'note', note,
        'assigned', case when assigned_to is not null then app.reply_name(assigned_to, p_org) end,
        'by', case when n_open = 0 and handled_by is not null then app.reply_name(handled_by, p_org) end)
        order by case when p_box in ('waiting','mine') and q is null then since end asc nulls last, last_at desc) from f), '[]')) into res;
  return res;
end $$;

-- opens a conversation and marks this person as looking at it (p_look false = just leaving)
create or replace function public.rp_thread(p_org uuid, p_mobile text, p_look boolean default true) returns jsonb
language plpgsql security definer set search_path to 'public','app' as $$
declare res jsonb; th reply_threads; cid uuid; sid uuid; other text;
begin
  perform app.need_reply(p_org);
  if not exists (select 1 from sms_replies where org_id = p_org and from_mobile = p_mobile) then raise exception 'No conversation with that number.'; end if;
  insert into reply_threads(org_id, mobile) values (p_org, p_mobile) on conflict do nothing;
  if not p_look then
    update reply_threads set viewing_by = null, viewing_at = null where org_id = p_org and mobile = p_mobile and viewing_by = auth.uid();
    return null;
  end if;
  update reply_threads set viewing_by = auth.uid(), viewing_at = now()
   where org_id = p_org and mobile = p_mobile and (viewing_by is null or viewing_by = auth.uid() or viewing_at < now() - interval '60 seconds');
  select * into th from reply_threads where org_id = p_org and mobile = p_mobile;
  if th.viewing_by is distinct from auth.uid() then other := app.reply_name(th.viewing_by, p_org); end if;
  select r.customer_id, r.store_id into cid, sid from sms_replies r where r.org_id = p_org and r.from_mobile = p_mobile and r.customer_id is not null order by r.received_at desc limit 1;
  select jsonb_build_object('mobile', p_mobile, 'customer_id', cid,
    'customer', (select full_name from customers where id = cid),
    'last_order', (select last_order from customers where id = cid),
    'store', (select s.name from stores s where s.id = coalesce(sid, (select store_id from customers where id = cid))),
    'opted_out', exists (select 1 from sms_suppression o where o.org_id = p_org and o.mobile = p_mobile),
    'dnc', exists (select 1 from do_not_contact d where d.org_id = p_org and d.customer_id = cid),
    'open', (select count(*) from sms_replies r where r.org_id = p_org and r.from_mobile = p_mobile and r.kind = 'reply' and r.status = 'open'),
    'assigned_to', th.assigned_to, 'assigned', case when th.assigned_to is not null then app.reply_name(th.assigned_to, p_org) end,
    'viewing', other,
    'messages', (select coalesce(jsonb_agg(m order by m->>'at'), '[]') from (
      select m from (
        select jsonb_build_object('id', x.id, 'dir', 'out', 'auto', true, 'at', to_char(x.sent_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'body', x.body, 'status', x.status) m
          from sms_sends x where x.org_id = p_org and x.mobile = p_mobile and x.status in ('sent','delivered') and x.sent_at is not null
        union all
        select jsonb_build_object('id', a.id, 'dir', 'out', 'auto', false, 'at', to_char(coalesce(a.sent_at, a.created_at) at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'body', a.body, 'status', a.status, 'error', a.error, 'by', app.reply_name(a.sent_by, p_org))
          from reply_answers a where a.org_id = p_org and a.mobile = p_mobile
        union all
        select jsonb_build_object('id', r.id, 'dir', 'in', 'kind', r.kind, 'at', to_char(r.received_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'body', r.body, 'status', r.status, 'note', r.note,
            'by', case when r.handled_by is not null then app.reply_name(r.handled_by, p_org) end)
          from sms_replies r where r.org_id = p_org and r.from_mobile = p_mobile) u
      order by m->>'at' desc limit 100) z)) into res;
  return res;
end $$;

create or replace function public.rp_set(p_org uuid, p_mobile text, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path to 'public','app' as $$
begin
  perform app.need_reply(p_org);
  if p_status = 'done' then
    update sms_replies set status = 'done', note = coalesce(nullif(trim(p_note), ''), note), handled_by = auth.uid(), handled_at = now()
     where org_id = p_org and from_mobile = p_mobile and kind = 'reply' and status = 'open';
    update reply_threads set assigned_to = null where org_id = p_org and mobile = p_mobile;
  elsif p_status = 'open' then
    update sms_replies set status = 'open', handled_by = null, handled_at = null
     where id = (select id from sms_replies where org_id = p_org and from_mobile = p_mobile and kind = 'reply' order by received_at desc limit 1);
  else raise exception 'bad status'; end if;
end $$;

create or replace function public.rp_people(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public','app' as $$
begin
  perform app.need_reply(p_org);
  return jsonb_build_object(
    'can', (select coalesce(jsonb_agg(jsonb_build_object('user_id', user_id, 'name', name, 'fixed', fixed) order by name), '[]') from app.reply_users(p_org)),
    'others', case when is_org_admin(p_org) then (select coalesce(jsonb_agg(distinct jsonb_build_object('user_id', m.user_id, 'name', m.full_name)), '[]')
       from memberships m where m.org_id = p_org and m.user_id not in (select user_id from app.reply_users(p_org))) else '[]'::jsonb end);
end $$;

create or replace function public.rp_access_set(p_org uuid, p_user uuid, p_on boolean) returns void
language plpgsql security definer set search_path to 'public','app' as $$
begin
  if not is_org_admin(p_org) then raise exception 'Admins only.' using errcode = '42501'; end if;
  if p_on then
    if not exists (select 1 from memberships where org_id = p_org and user_id = p_user) then raise exception 'That person needs a Hangr Ops login first.'; end if;
    insert into reply_access(org_id, user_id, added_by) values (p_org, p_user, auth.uid()) on conflict do nothing;
  else
    delete from reply_access where org_id = p_org and user_id = p_user;
    update reply_threads set assigned_to = null where org_id = p_org and assigned_to = p_user;
  end if;
end $$;

create or replace function public.rp_assign(p_org uuid, p_mobile text, p_user uuid) returns void
language plpgsql security definer set search_path to 'public','app' as $$
begin
  perform app.need_reply(p_org);
  if p_user is not null and not exists (select 1 from app.reply_users(p_org) where user_id = p_user) then raise exception 'That person can''t answer replies.'; end if;
  if not exists (select 1 from sms_replies where org_id = p_org and from_mobile = p_mobile) then raise exception 'No conversation with that number.'; end if;
  insert into reply_threads(org_id, mobile, assigned_to) values (p_org, p_mobile, p_user)
    on conflict (org_id, mobile) do update set assigned_to = excluded.assigned_to, viewing_by = null, viewing_at = null;
end $$;

-- p_what: 'marketing' (no more offers) or 'all' (every text). Only an admin undoes either, in Hangr Ops.
create or replace function public.rp_stop(p_org uuid, p_mobile text, p_what text) returns void
language plpgsql security definer set search_path to 'public','app' as $$
declare cid uuid; who text := app.reply_name(auth.uid(), p_org);
begin
  perform app.need_reply(p_org);
  if not exists (select 1 from sms_replies where org_id = p_org and from_mobile = p_mobile) then raise exception 'No conversation with that number.'; end if;
  if p_what = 'all' then
    insert into sms_suppression(org_id, mobile, reason, source) values (p_org, p_mobile, 'Asked by text reply (logged by ' || who || ')', 'replies') on conflict do nothing;
    update sms_sends set status = 'suppressed', error = 'opted out' where org_id = p_org and mobile = p_mobile and status = 'queued';
    perform public.rp_set(p_org, p_mobile, 'done', 'All texts stopped');
  elsif p_what = 'marketing' then
    select customer_id into cid from sms_replies where org_id = p_org and from_mobile = p_mobile and customer_id is not null order by received_at desc limit 1;
    if cid is null then raise exception 'This number isn''t matched to a customer. Use Stop all texts instead.'; end if;
    insert into do_not_contact(org_id, customer_id, reason, logged_by) values (p_org, cid, 'Asked by text reply', who) on conflict do nothing;
    update sms_sends set status = 'suppressed', error = 'do not contact' where org_id = p_org and customer_id = cid and status = 'queued' and is_marketing;
  else raise exception 'bad choice'; end if;
end $$;

create or replace function public.rp_quick(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public','app' as $$
begin
  perform app.need_reply(p_org);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'body', body, 'live', live) order by sort, title), '[]')
    from reply_quick where org_id = p_org and (live or is_org_admin(p_org)));
end $$;
create or replace function public.rp_quick_save(p_org uuid, p_id uuid, p_title text, p_body text, p_live boolean) returns void
language plpgsql security definer set search_path to 'public','app' as $$
begin
  if not is_org_admin(p_org) then raise exception 'Admins only.' using errcode = '42501'; end if;
  if coalesce(trim(p_title), '') = '' or coalesce(trim(p_body), '') = '' then raise exception 'Give it a name and some wording.'; end if;
  if p_id is null then insert into reply_quick(org_id, title, body, live) values (p_org, trim(p_title), trim(p_body), p_live);
  else update reply_quick set title = trim(p_title), body = trim(p_body), live = p_live, updated_at = now() where id = p_id and org_id = p_org; end if;
end $$;
create or replace function public.rp_quick_delete(p_org uuid, p_id uuid) returns void
language plpgsql security definer set search_path to 'public','app' as $$
begin
  if not is_org_admin(p_org) then raise exception 'Admins only.' using errcode = '42501'; end if;
  delete from reply_quick where id = p_id and org_id = p_org;
end $$;

-- step 1 of a send, called with the person's own login by the `replies` edge function: checks everything and
-- writes the row. p_id comes from the phone, so a retry can't create (or send) a second text.
create or replace function public.rp_answer_begin(p_org uuid, p_mobile text, p_id uuid, p_body text) returns jsonb
language plpgsql security definer set search_path to 'public','app' as $$
declare s sms_settings; a reply_answers; b text := trim(p_body); n int;
begin
  perform app.need_reply(p_org);
  if coalesce(b, '') = '' then raise exception 'Type a reply first.'; end if;
  if length(b) > 800 then raise exception 'Keep it under 800 characters.'; end if;
  select * into s from sms_settings where org_id = p_org;
  if s.org_id is null or s.mode = 'off' then raise exception 'Texting is switched off in Hangr Ops.'; end if;
  if s.provider <> 'mobilemessage' then raise exception 'Replies only send through Mobile Message.'; end if;
  if s.mode = 'test' and p_mobile is distinct from s.test_mobile then raise exception 'Texting is in test mode, so only the test mobile can be texted.'; end if;
  if not exists (select 1 from sms_replies where org_id = p_org and from_mobile = p_mobile) then raise exception 'You can only text someone who has texted us.'; end if;
  if exists (select 1 from sms_suppression where org_id = p_org and mobile = p_mobile) then raise exception 'This number has opted out of texts. Call them instead.'; end if;
  insert into reply_answers(id, org_id, mobile, body, sent_by) values (p_id, p_org, p_mobile, b, auth.uid()) on conflict (id) do nothing;
  get diagnostics n = row_count;
  select * into a from reply_answers where id = p_id;
  if a.org_id <> p_org or a.mobile <> p_mobile or a.body <> b or a.sent_by is distinct from auth.uid() then raise exception 'That message was already used. Try again.'; end if;
  return jsonb_build_object('id', a.id, 'new', n = 1, 'status', a.status, 'body', a.body, 'from', s.from_number, 'cost', s.cost_per_sms);
end $$;

-- step 2, service role only
create or replace function public.rp_answer_end(p_id uuid, p_ok boolean, p_sid text, p_cost numeric, p_error text) returns void
language plpgsql security definer set search_path to 'public','app' as $$
declare a reply_answers;
begin
  update reply_answers set status = case when p_ok then 'sent' else 'failed' end, provider_sid = p_sid, cost = p_cost,
    error = p_error, sent_at = case when p_ok then now() end where id = p_id and status = 'sending' returning * into a;
  if a.id is not null and p_ok then
    update sms_replies set status = 'done', note = coalesce(note, 'Texted back'), handled_by = a.sent_by, handled_at = now()
     where org_id = a.org_id and from_mobile = a.mobile and kind = 'reply' and status = 'open' and received_at <= a.created_at;
    update reply_threads t set assigned_to = null where t.org_id = a.org_id and t.mobile = a.mobile
      and not exists (select 1 from sms_replies r where r.org_id = a.org_id and r.from_mobile = a.mobile and r.kind = 'reply' and r.status = 'open');
  end if;
end $$;

create or replace function public.rp_push_save(p_endpoint text, p_p256dh text, p_auth text, p_device text) returns void
language plpgsql security definer set search_path to 'public','app' as $$
begin
  if auth.uid() is null or not app.mfa_ok() then raise exception 'Sign in first.' using errcode = '28000'; end if;
  if not exists (select 1 from orgs o where app.can_reply(o.id)) then raise exception 'This login can''t answer replies.' using errcode = '42501'; end if;
  -- only the real push services, so this can't be used to make the server call other addresses
  if p_endpoint !~ '^https://([a-z0-9-]+\.)*(push\.apple\.com|googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)/' then raise exception 'This browser''s notifications aren''t supported.'; end if;
  insert into push_subs(user_id, app, endpoint, p256dh, auth, device) values (auth.uid(), 'replies', p_endpoint, p_p256dh, p_auth, left(p_device, 200))
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device;
end $$;
create or replace function public.rp_push_remove(p_endpoint text) returns void
language sql security definer set search_path to 'public','app' as $$ delete from push_subs where endpoint = p_endpoint and user_id = auth.uid() $$;

-- who to notify about a conversation (service role): the person it was passed to, otherwise everyone who can answer
create or replace function public.rp_push_targets(p_org uuid, p_mobile text) returns jsonb
language sql stable security definer set search_path to 'public','app' as $$
  select jsonb_build_object(
    'waiting', (select count(distinct from_mobile) from sms_replies where org_id = p_org and kind = 'reply' and status = 'open'),
    'title', coalesce((select trim(split_part(c.full_name, ' ', 1) || ' ' || left(split_part(c.full_name, ' ', 2), 1)) from sms_replies r join customers c on c.id = r.customer_id
                where r.org_id = p_org and r.from_mobile = p_mobile order by r.received_at desc limit 1), 'A customer'),
    'store', (select s.name from sms_replies r join stores s on s.id = r.store_id where r.org_id = p_org and r.from_mobile = p_mobile order by r.received_at desc limit 1),
    'subs', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'endpoint', p.endpoint, 'p256dh', p.p256dh, 'auth', p.auth)), '[]')
       from push_subs p join app.reply_users(p_org) u on u.user_id = p.user_id
      where p.app = 'replies' and p.user_id = coalesce((select assigned_to from reply_threads where org_id = p_org and mobile = p_mobile), p.user_id))) $$;

-- a new customer reply asks the edge function to notify. Never allowed to stop the reply being saved.
create or replace function app.reply_notify() returns trigger
language plpgsql security definer set search_path to 'public','app' as $$
begin
  if new.kind = 'reply' and extract(hour from now() at time zone 'Australia/Melbourne') between 7 and 19
     and exists (select 1 from push_subs where app = 'replies') then
    perform net.http_post(url := 'https://pswvmkrtnantiwjoexyq.supabase.co/functions/v1/replies',
      headers := jsonb_build_object('Content-Type','application/json','x-hangr-cron',(select value from internal_secrets where key = 'cron')),
      body := jsonb_build_object('action','notify','org',new.org_id,'mobile',new.from_mobile), timeout_milliseconds := 20000);
  end if;
  return new;
exception when others then
  raise warning 'reply_notify: %', sqlerrm; return new;
end $$;
drop trigger if exists reply_notify on public.sms_replies;
create trigger reply_notify after insert on public.sms_replies for each row execute function app.reply_notify();

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname ~ '^rp_' loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    if f::text ~ 'rp_(answer_end|push_targets)\(' then execute format('grant execute on function %s to service_role', f);
    else execute format('grant execute on function %s to authenticated', f); end if;
  end loop;
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname in ('need_reply','reply_users','reply_name','reply_notify') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop; end $$;

-- app switcher
do $$ declare d text; begin
  select pg_get_functiondef('public.my_hangr_apps()'::regprocedure) into d;
  if position('replies.hangr.au' in d) = 0 then
    d := replace(d, E'\n  ) x;', E'\n    union all\n    select 7, jsonb_build_object(''app'',''replies'',''name'',''Replies'',''url'',''https://replies.hangr.au/'')\n     where coalesce((select value = ''on'' from public.internal_secrets where key = ''replies_live''), false)\n       and exists (select 1 from public.orgs o where app.can_reply(o.id))\n  ) x;');
    if position('replies.hangr.au' in d) = 0 then raise exception 'my_hangr_apps not patched'; end if;
    execute d;
  end if; end $$;
