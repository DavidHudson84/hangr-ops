-- 0145 (23 Dec 2026): staff announcements, shown full screen after sign-in in any Hangr app.
-- Schema msg is closed to the browser. Everything goes through public.msg_* functions, which take either an email
-- login with a fresh authenticator code or a SameDay PIN token (same resolver as TrainingDay: training.who).
-- OFF per business until msg.settings.is_on is true; while off nothing pops up and nothing can be sent.
-- Additive: no existing table or function is changed. Named sender rows are added by SQL, never in this file.
--
-- Audience keys: all | stores | store:<uuid> | team:plant|drivers|office|dr_drapes | person:<uuid>
-- They're matched against msg.tags() when a message is READ, so someone who starts next week is covered.
-- Sender scopes: anyone | stores | store:<uuid> | team:<name>. Admins always have 'anyone'; a store co-ordinator always
-- has the stores on their membership; everyone else needs a row in msg.senders.

create schema if not exists msg;
revoke all on schema msg from public, anon, authenticated;

create table if not exists msg.settings (
  org_id uuid primary key references public.orgs(id) on delete cascade,
  is_on boolean not null default false,
  updated_at timestamptz not null default now(), updated_by uuid);
create table if not exists msg.senders (
  org_id uuid not null references public.orgs(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  scope text not null check (scope ~ '^(anyone|stores|store:[0-9a-f-]{36}|team:(plant|drivers|office|dr_drapes))$'),
  added_at timestamptz not null default now(),
  primary key (org_id, person_id, scope));
create table if not exists msg.messages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  kind text not null check (kind in ('message','must_read','celebration')),
  title text not null check (length(title) between 1 and 120),
  body text not null check (length(body) between 1 and 4000),
  link_url text check (link_url ~ '^https://([a-z0-9-]+\.)*hangr\.au(/[^[:space:]"<>]*)?$'),
  link_label text check (length(link_label) <= 60),
  open_replies boolean not null default false,
  sender_person uuid not null references public.people(id),
  publish_at timestamptz not null default now(),
  expires_at timestamptz check (expires_at > publish_at),
  created_at timestamptz not null default now(),
  withdrawn_at timestamptz, withdrawn_by uuid,
  replies_seen_at timestamptz);
create index if not exists msg_messages_live on msg.messages(org_id, publish_at desc);
create table if not exists msg.audience (
  message_id uuid not null references msg.messages(id) on delete cascade,
  key text not null check (key ~ '^(all|stores|store:[0-9a-f-]{36}|team:(plant|drivers|office|dr_drapes)|person:[0-9a-f-]{36})$'),
  primary key (message_id, key));
create table if not exists msg.receipts (
  message_id uuid not null references msg.messages(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  read_at timestamptz not null default now(), app text,
  primary key (message_id, person_id));
create table if not exists msg.replies (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references msg.messages(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  body text not null check (length(body) between 1 and 1000),
  at timestamptz not null default now());
create index if not exists msg_replies_message on msg.replies(message_id, at);

do $$ declare t text; begin
  foreach t in array array['settings','senders','messages','audience','receipts','replies'] loop
    execute format('alter table msg.%I enable row level security', t);
    execute format('revoke all on msg.%I from public, anon, authenticated', t);
  end loop; end $$;

-- ---------- who is in what ----------
-- Every active person and the audience keys they fall under. The org chart position decides first; the payroll home
-- section only counts when they hold no position. Outside people (accountant, directors) are only reachable by name.
create or replace function msg.tags(p_org uuid, p_person uuid default null) returns table(person_id uuid, key text)
language sql stable security definer set search_path to '' as $$
  with p as (select id, org_id, kind, eh_employee_id from public.people
              where org_id = p_org and active and (p_person is null or id = p_person)),
  pos as (select p.id pid, q.area, q.store_id from p
            join public.position_holders h on h.org_id = p.org_id and h.eh_employee_id = p.eh_employee_id
            join public.positions q on q.id = h.position_id),
  home as (select p.id pid, l.section, l.store_id from p
             join public.labour_staff s on s.org_id = p.org_id and s.eh_employee_id = p.eh_employee_id
             join public.labour_locations l on l.org_id = s.org_id and l.eh_location_id = s.home_location_id
            where not exists (select 1 from pos where pos.pid = p.id)),
  crew as (select p.id pid, c.team, st.id store_id from p
             join public.person_logins l on l.person_id = p.id and l.system = 'sameday_crew'
             join sameday.crew c on c.id::text = l.external_id and c.is_active
             left join sameday.stock_locations sl on sl.id = c.stock_location_id and sl.kind = 'store'
             left join public.stores st on st.org_id = p.org_id and st.code = sl.code),
  drv as (select p.id pid from p
            join public.person_logins l on l.person_id = p.id and l.system = 'sameday_driver'
            join sameday.drivers d on d.id::text = l.external_id and d.is_active),
  mem as (select p.id pid, m.role, m.store_id from p
            join public.person_logins l on l.person_id = p.id and l.system = 'ops_user'
            join public.memberships m on m.user_id::text = l.external_id and m.org_id = p.org_id),
  raw as (
    select id pid, 'person:' || id k from p
    union select id, 'all' from p where kind is distinct from 'external'
    union select pid, 'all' from mem where role = 'va'
    union select pid, 'team:plant' from pos where area = 'plant'
    union select pid, 'team:plant' from home where section in ('dc_production','plant_shared','pressing','restoration','shirts','wash_fold')
    union select pid, 'team:plant' from crew where coalesce(team, '') not in ('Store counter','Front desk')
    union select pid, 'team:drivers' from pos where area = 'delivery'
    union select pid, 'team:drivers' from home where section = 'delivery'
    union select pid, 'team:drivers' from drv
    union select id, 'team:office' from p where kind = 'office'
    union select pid, 'team:office' from pos where area in ('office','management','service')
    union select pid, 'team:office' from mem where role = 'va'
    union select pid, 'team:dr_drapes' from pos where area = 'dr_drapes'
    union select pid, 'team:dr_drapes' from home where section = 'dr_drapes'
    union select pid, 'store:' || store_id from pos where area = 'stores' and store_id is not null
    union select pid, 'store:' || store_id from home where section in ('store_service','alterations') and store_id is not null
    union select pid, 'store:' || store_id from crew where store_id is not null
    union select pid, 'store:' || store_id from mem where role = 'store_manager' and store_id is not null)
  select pid, k from raw union select pid, 'stores' from raw where k like 'store:%' $$;

-- people who can open at least one Hangr app (an email login, or a PIN that has been set)
create or replace function msg.has_login(p_person uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.person_logins l where l.person_id = p_person and (
      l.system in ('ops_user','sameday_user','consultant_user','lab_member')
      or (l.system = 'sameday_crew' and exists (select 1 from sameday.crew c where c.id::text = l.external_id and c.is_active and c.pin_hash is not null))
      or (l.system = 'sameday_driver' and exists (select 1 from sameday.drivers d where d.id::text = l.external_id and d.is_active and d.pin_hash is not null)))) $$;

create or replace function msg.is_on(p_org uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select coalesce((select is_on from msg.settings where org_id = p_org), false) $$;

create or replace function msg.scopes(p_org uuid, p_person uuid, p_admin boolean) returns text[]
language sql stable security definer set search_path to '' as $$
  select coalesce(array_agg(distinct s), '{}') from (
    select 'anyone' s where p_admin
    union select scope from msg.senders where org_id = p_org and person_id = p_person
    union select 'store:' || m.store_id from public.memberships m
      join public.person_logins l on l.system = 'ops_user' and l.external_id = m.user_id::text and l.person_id = p_person
     where m.org_id = p_org and m.role = 'store_manager' and m.store_id is not null) x $$;

create or replace function msg.may_send(p_org uuid, p_scopes text[], p_key text) returns boolean
language sql stable security definer set search_path to '' as $$
  select 'anyone' = any(p_scopes) or p_key = any(p_scopes)
      or (p_key like 'store:%' and 'stores' = any(p_scopes))
      or (p_key like 'person:%' and exists (
            select 1 from msg.tags(p_org, substr(p_key, 8)::uuid) t where t.key = any(p_scopes))) $$;

-- the signed-in, still-active person (PIN token or email login with a fresh code)
create or replace function msg.me(p_token text default null)
returns table(person_id uuid, org_id uuid, name text, is_admin boolean, via text)
language plpgsql security definer set search_path to '' as $$
begin
  return query select w.person_id, w.org_id, w.name, w.is_admin, w.via from training.who(p_token) w
    join public.people p on p.id = w.person_id and p.active;
  if not found then raise exception 'This login isn''t active in Hangr.' using errcode = '28000'; end if;
end $$;

-- sending and results need an email login, never a PIN
create or replace function msg.need_sender() returns table(person_id uuid, org_id uuid, name text, is_admin boolean, scopes text[])
language plpgsql security definer set search_path to '' as $$
declare m record; s text[];
begin
  select * into m from msg.me(null);
  s := msg.scopes(m.org_id, m.person_id, m.is_admin);
  if cardinality(s) = 0 then raise exception 'This login can''t send announcements. Ask David.' using errcode = '42501'; end if;
  return query select m.person_id, m.org_id, m.name, m.is_admin, s;
end $$;

create or replace function msg.is_for(p_message uuid, p_org uuid, p_person uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from msg.audience a join msg.tags(p_org, p_person) t on t.key = a.key where a.message_id = p_message) $$;

create or replace function msg.key_label(p_key text) returns text
language sql stable security definer set search_path to '' as $$
  select case when p_key = 'all' then 'Everyone' when p_key = 'stores' then 'All stores'
    when p_key = 'team:plant' then 'Plant' when p_key = 'team:drivers' then 'Drivers'
    when p_key = 'team:office' then 'Office' when p_key = 'team:dr_drapes' then 'Dr Drapes'
    when p_key like 'store:%' then (select name from public.stores where id = substr(p_key, 7)::uuid)
    else (select full_name from public.people where id = substr(p_key, 8)::uuid) end $$;

-- ---------- reading (PIN or email) ----------
-- What to pop up. Never raises: any problem just means nothing to show, so it can't hold up an app.
create or replace function public.msg_inbox(p_token text default null, p_all boolean default false) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare m record; res jsonb;
begin
  select * into m from msg.me(p_token);
  if not msg.is_on(m.org_id) then return jsonb_build_object('on', false, 'items', '[]'::jsonb); end if;
  with tag as (select key from msg.tags(m.org_id, m.person_id)),
  x as (select g.*, r.read_at from msg.messages g
          left join msg.receipts r on r.message_id = g.id and r.person_id = m.person_id
         where g.org_id = m.org_id and g.withdrawn_at is null and g.publish_at <= now() and g.sender_person <> m.person_id
           and exists (select 1 from msg.audience a join tag on tag.key = a.key where a.message_id = g.id)
           and case when p_all then g.publish_at > now() - interval '90 days' or r.read_at is null and g.kind = 'must_read'
                    else r.read_at is null and (g.expires_at is null or g.expires_at > now()) end
         order by g.publish_at desc limit 50)
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'title', x.title, 'body', x.body,
      'link_url', x.link_url, 'link_label', x.link_label, 'from', (select full_name from public.people where id = x.sender_person),
      'at', x.publish_at, 'read_at', x.read_at, 'open_replies', x.open_replies,
      'replies', (select coalesce(jsonb_agg(jsonb_build_object('name', p.full_name, 'mine', q.person_id = m.person_id, 'body', q.body, 'at', q.at) order by q.at), '[]')
                    from msg.replies q join public.people p on p.id = q.person_id
                   where q.message_id = x.id and (x.open_replies or q.person_id = m.person_id)))
      order by case when p_all then null else (x.kind = 'must_read') end desc nulls last,
               case when p_all then x.publish_at end desc, x.publish_at), '[]') into res from x;
  return jsonb_build_object('on', true, 'me', m.person_id, 'items', res);
exception when others then return jsonb_build_object('on', false, 'items', '[]'::jsonb);
end $$;

create or replace function msg.need_mine(p_org uuid, p_person uuid, p_id uuid) returns msg.messages
language plpgsql stable security definer set search_path to '' as $$
declare g msg.messages;
begin
  select * into g from msg.messages where id = p_id and org_id = p_org and withdrawn_at is null and publish_at <= now();
  if g.id is null or not msg.is_on(p_org) or not msg.is_for(p_id, p_org, p_person) then
    raise exception 'That message isn''t available any more.' using errcode = '42501'; end if;
  return g;
end $$;

-- p_got = the Got it button. A must-read only counts as read through that button.
create or replace function public.msg_read(p_id uuid, p_token text default null, p_got boolean default false, p_app text default null) returns boolean
language plpgsql security definer set search_path to '' as $$
declare m record; g msg.messages;
begin
  select * into m from msg.me(p_token);
  g := msg.need_mine(m.org_id, m.person_id, p_id);
  if g.kind = 'must_read' and not coalesce(p_got, false) then return false; end if;
  insert into msg.receipts(message_id, person_id, app) values (p_id, m.person_id, left(p_app, 30)) on conflict do nothing;
  return true;
end $$;

create or replace function public.msg_reply(p_id uuid, p_body text, p_token text default null) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare m record; g msg.messages; b text := trim(coalesce(p_body, ''));
begin
  select * into m from msg.me(p_token);
  g := msg.need_mine(m.org_id, m.person_id, p_id);
  if b = '' then raise exception 'Type a reply first.'; end if;
  if length(b) > 1000 then raise exception 'That reply is too long. Keep it under 1,000 characters.'; end if;
  if (select count(*) from msg.replies where message_id = p_id and person_id = m.person_id) >= 10 then
    raise exception 'That''s ten replies to this message. Give them a call instead.'; end if;
  insert into msg.replies(message_id, person_id, body) values (p_id, m.person_id, b);
  return jsonb_build_object('name', m.name, 'mine', true, 'body', b, 'at', now());
end $$;

-- ---------- sending (email login only) ----------
create or replace function public.msg_home() returns jsonb
language plpgsql security definer set search_path to '' as $$
declare m record; s text[]; res jsonb;
begin
  select * into m from msg.me(null);
  s := msg.scopes(m.org_id, m.person_id, m.is_admin);
  res := jsonb_build_object('on', msg.is_on(m.org_id), 'org', m.org_id, 'admin', m.is_admin, 'can_send', cardinality(s) > 0, 'name', m.name);
  if cardinality(s) = 0 then return res; end if;
  return res || jsonb_build_object(
    'groups', (with t as (select * from msg.tags(m.org_id)),
      k(key, sort) as (values ('all', 0), ('stores', 1), ('team:plant', 2), ('team:drivers', 3), ('team:office', 4), ('team:dr_drapes', 5)
                 union all select 'store:' || id, 10 + coalesce(sort, 0) from public.stores where org_id = m.org_id and active)
      select coalesce(jsonb_agg(jsonb_build_object('key', k.key, 'label', msg.key_label(k.key), 'n', (select count(*) from t where t.key = k.key)) order by k.sort), '[]')
        from k where msg.may_send(m.org_id, s, k.key) and exists (select 1 from t where t.key = k.key)),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('key', 'person:' || p.id, 'label', p.full_name, 'login', msg.has_login(p.id)) order by lower(p.full_name)), '[]')
        from public.people p where p.org_id = m.org_id and p.active and p.id <> m.person_id and msg.may_send(m.org_id, s, 'person:' || p.id)),
    'courses', (select coalesce(jsonb_agg(jsonb_build_object('slug', c.slug, 'title', c.title) order by c.title), '[]')
        from training.courses c where c.status = 'live' and (c.org_id is null or c.org_id = m.org_id)),
    'senders', case when m.is_admin then (select coalesce(jsonb_agg(jsonb_build_object('name', n, 'scope', sc, 'email', em) order by n, sc), '[]') from (
        select p.full_name n, case x.scope when 'anyone' then 'Anyone' else msg.key_label(x.scope) end sc,
          exists (select 1 from public.person_logins l where l.person_id = p.id and l.system in ('ops_user','sameday_user','consultant_user','lab_member')) em
        from public.people p cross join lateral unnest(msg.scopes(p.org_id, p.id, false)) x(scope) where p.org_id = m.org_id and p.active) z) end);
end $$;

create or replace function msg.check_keys(p_org uuid, p_scopes text[], p_keys text[]) returns text[]
language plpgsql stable security definer set search_path to '' as $$
declare k text; ks text[];
begin
  select array_agg(distinct x) into ks from unnest(p_keys) x where x is not null;
  if coalesce(cardinality(ks), 0) = 0 then raise exception 'Pick who it goes to.'; end if;
  if cardinality(ks) > 100 then raise exception 'That''s too many names. Pick a team or store instead.'; end if;
  foreach k in array ks loop
    if k !~ '^(all|stores|store:[0-9a-f-]{36}|team:(plant|drivers|office|dr_drapes)|person:[0-9a-f-]{36})$'
       or (k like 'store:%' and not exists (select 1 from public.stores where id = substr(k, 7)::uuid and org_id = p_org and active))
       or (k like 'person:%' and not exists (select 1 from public.people where id = substr(k, 8)::uuid and org_id = p_org and active)) then
      raise exception 'One of the people or groups isn''t in this business.' using errcode = '42501'; end if;
    if not msg.may_send(p_org, p_scopes, k) then
      raise exception 'You can''t send to %. Ask David if you need to.', msg.key_label(k) using errcode = '42501'; end if;
  end loop;
  return ks;
end $$;

-- how many it reaches, and who can't see it because they have no login or PIN yet
create or replace function public.msg_reach(p_keys text[]) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare m record; ks text[];
begin
  select * into m from msg.need_sender();
  ks := msg.check_keys(m.org_id, m.scopes, p_keys);
  return (select jsonb_build_object('n', count(*), 'no_login', coalesce(jsonb_agg(p.full_name order by p.full_name) filter (where not msg.has_login(p.id)), '[]'))
    from public.people p where p.id <> m.person_id and p.id in (select person_id from msg.tags(m.org_id) where key = any(ks)));
end $$;

-- p: kind, title, body, link_url, link_label, open_replies, keys[], publish_local ('YYYY-MM-DDTHH:MI' in the
-- business's own time zone, blank = now), expires_days (blank = no end)
create or replace function public.msg_send(p jsonb) returns uuid
language plpgsql security definer set search_path to '' as $$
declare m record; ks text[]; v uuid; at_ timestamptz := now(); tz text; d int;
begin
  select * into m from msg.need_sender();
  if not msg.is_on(m.org_id) then raise exception 'Announcements aren''t switched on yet.' using errcode = '42501'; end if;
  ks := msg.check_keys(m.org_id, m.scopes, array(select jsonb_array_elements_text(coalesce(p->'keys', '[]'))));
  if trim(coalesce(p->>'title', '')) = '' or trim(coalesce(p->>'body', '')) = '' then raise exception 'Add a heading and a message.'; end if;
  if length(trim(p->>'title')) > 120 then raise exception 'Keep the heading under 120 characters.'; end if;
  if length(trim(p->>'body')) > 4000 then raise exception 'Keep the message under 4,000 characters.'; end if;
  if nullif(p->>'link_url', '') is not null and p->>'link_url' !~ '^https://([a-z0-9-]+\.)*hangr\.au(/[^[:space:]"<>]*)?$' then
    raise exception 'Links can only go to a Hangr app.'; end if;
  if nullif(p->>'publish_local', '') is not null then
    select coalesce(timezone, 'Australia/Melbourne') into tz from public.orgs where id = m.org_id;
    at_ := (p->>'publish_local')::timestamp at time zone tz;
    if at_ < now() - interval '2 minutes' then raise exception 'That time has already passed.'; end if;
    if at_ > now() + interval '1 year' then raise exception 'Schedule it within the next year.'; end if;
  end if;
  d := nullif(p->>'expires_days', '')::int;
  if d is not null and d not between 1 and 365 then raise exception 'Stop showing it after 1 to 365 days.'; end if;
  insert into msg.messages(org_id, kind, title, body, link_url, link_label, open_replies, sender_person, publish_at, expires_at)
  values (m.org_id, coalesce(p->>'kind', 'message'), trim(p->>'title'), trim(p->>'body'), nullif(p->>'link_url', ''),
    left(nullif(trim(p->>'link_label'), ''), 60), coalesce((p->>'open_replies')::boolean, false), m.person_id, at_,
    at_ + make_interval(days => d)) returning id into v;
  insert into msg.audience(message_id, key) select v, unnest(ks);
  return v;
end $$;

-- own messages; admins see everyone's
create or replace function public.msg_sent() returns jsonb
language plpgsql security definer set search_path to '' as $$
declare m record;
begin
  select * into m from msg.need_sender();
  return (with t as (select * from msg.tags(m.org_id)),
    g as (select * from msg.messages where org_id = m.org_id and (m.is_admin or sender_person = m.person_id) order by publish_at desc limit 100)
    select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'kind', g.kind, 'title', g.title, 'publish_at', g.publish_at, 'expires_at', g.expires_at,
      'withdrawn_at', g.withdrawn_at, 'from', (select full_name from public.people where id = g.sender_person), 'mine', g.sender_person = m.person_id,
      'to', (select string_agg(msg.key_label(a.key), ', ' order by a.key) from msg.audience a where a.message_id = g.id),
      'n', (select count(distinct t.person_id) from t join msg.audience a on a.key = t.key where a.message_id = g.id and t.person_id <> g.sender_person),
      'read', (select count(*) from msg.receipts r where r.message_id = g.id
                 and exists (select 1 from t join msg.audience a on a.key = t.key where a.message_id = g.id and t.person_id = r.person_id)),
      'replies', (select count(*) from msg.replies r where r.message_id = g.id),
      'new_replies', (select count(*) from msg.replies r where g.sender_person = m.person_id and r.message_id = g.id and r.at > coalesce(g.replies_seen_at, '-infinity')))
      order by g.publish_at desc), '[]') from g);
end $$;

create or replace function msg.need_own(p_org uuid, p_person uuid, p_admin boolean, p_id uuid) returns msg.messages
language plpgsql stable security definer set search_path to '' as $$
declare g msg.messages;
begin
  select * into g from msg.messages where id = p_id and org_id = p_org and (p_admin or sender_person = p_person);
  if g.id is null then raise exception 'You can only open announcements you sent.' using errcode = '42501'; end if;
  return g;
end $$;

create or replace function public.msg_detail(p_id uuid) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare m record; g msg.messages; res jsonb;
begin
  select * into m from msg.need_sender();
  g := msg.need_own(m.org_id, m.person_id, m.is_admin, p_id);
  select to_jsonb(g) - 'withdrawn_by' || jsonb_build_object(
    'from', (select full_name from public.people where id = g.sender_person), 'mine', g.sender_person = m.person_id,
    'to', (select string_agg(msg.key_label(a.key), ', ' order by a.key) from msg.audience a where a.message_id = g.id),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('name', p.full_name, 'read_at', r.read_at, 'app', r.app, 'login', msg.has_login(p.id)) order by r.read_at desc nulls last, lower(p.full_name)), '[]')
       from public.people p left join msg.receipts r on r.message_id = g.id and r.person_id = p.id
      where p.id <> g.sender_person and (p.id in (select t.person_id from msg.tags(m.org_id) t join msg.audience a on a.key = t.key where a.message_id = g.id))),
    'replies', (select coalesce(jsonb_agg(jsonb_build_object('name', p.full_name, 'body', q.body, 'at', q.at,
         'new', g.sender_person = m.person_id and q.at > coalesce(g.replies_seen_at, '-infinity')) order by q.at), '[]')
       from msg.replies q join public.people p on p.id = q.person_id where q.message_id = g.id)) into res;
  if g.sender_person = m.person_id then update msg.messages set replies_seen_at = now() where id = g.id; end if;
  return res;
end $$;

-- stops it showing (or cancels a scheduled one); the record of who read it stays
create or replace function public.msg_withdraw(p_id uuid) returns void
language plpgsql security definer set search_path to '' as $$
declare m record; g msg.messages;
begin
  select * into m from msg.need_sender();
  g := msg.need_own(m.org_id, m.person_id, m.is_admin, p_id);
  update msg.messages set withdrawn_at = now(), withdrawn_by = auth.uid() where id = g.id and withdrawn_at is null;
end $$;

create or replace function public.msg_switch(p_on boolean) returns boolean
language plpgsql security definer set search_path to '' as $$
declare m record;
begin
  select * into m from msg.me(null);
  if not m.is_admin then raise exception 'Only an admin can switch announcements on or off.' using errcode = '42501'; end if;
  insert into msg.settings(org_id, is_on, updated_by) values (m.org_id, coalesce(p_on, false), auth.uid())
    on conflict (org_id) do update set is_on = excluded.is_on, updated_at = now(), updated_by = excluded.updated_by;
  return coalesce(p_on, false);
end $$;

-- ---------- grants ----------
revoke all on all functions in schema msg from public, anon, authenticated;
revoke all on function public.msg_inbox(text, boolean), public.msg_read(uuid, text, boolean, text), public.msg_reply(uuid, text, text),
  public.msg_home(), public.msg_reach(text[]), public.msg_send(jsonb), public.msg_sent(), public.msg_detail(uuid),
  public.msg_withdraw(uuid), public.msg_switch(boolean) from public, anon, authenticated;
-- PIN users have no Supabase login, so the three reading functions are open to anon and check the token themselves
grant execute on function public.msg_inbox(text, boolean), public.msg_read(uuid, text, boolean, text), public.msg_reply(uuid, text, text) to anon, authenticated;
grant execute on function public.msg_home(), public.msg_reach(text[]), public.msg_send(jsonb), public.msg_sent(), public.msg_detail(uuid),
  public.msg_withdraw(uuid), public.msg_switch(boolean) to authenticated;

insert into msg.settings(org_id) select id from public.orgs on conflict do nothing;
