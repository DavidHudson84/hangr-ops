-- 0099 Account CRM (single login step 6c, 11 Dec 2026). Ops and SameDay as the CRM for account customers.
-- David's decisions: office, account owners and drivers log; problems have a type, owner, due date and open >
-- resolved, and open ones show on Account health and in the Monday email; each account page also holds contacts,
-- follow-ups, agreed terms and one timeline. Jess and Peri get a new "Account manager" login role: Accounts and the
-- CRM for every commercial account, no labour, wages, retail customers or marketing. Driver issues logged in
-- SameDay show on the account timeline and in "Driver reports to review"; one click makes one a problem.

-- ---------- the Account manager role ----------
alter table public.memberships drop constraint if exists memberships_role_check;
alter table public.memberships add constraint memberships_role_check
  check (role = any (array['org_admin','store_manager','va','viewer','marketing','accounts']));
alter table public.invites drop constraint if exists invites_role_check;
alter table public.invites add constraint invites_role_check
  check (role = any (array['platform','org_admin','store_manager','va','viewer','marketing','accounts']));

create or replace function public.is_acct_manager(p_org uuid) returns boolean language sql stable security definer
  set search_path = public, app as $$
  select is_org_admin(p_org) or (app.mfa_ok() and exists (select 1 from memberships where user_id = auth.uid() and org_id = p_org and role = 'accounts')) $$;
create or replace function app.acct_org_ids() returns uuid[] language sql stable security definer set search_path = public, app as $$
  select coalesce(array_agg(o.id), '{}') from orgs o where is_acct_manager(o.id) $$;
create or replace function app.acct_reader_org_ids() returns uuid[] language sql stable security definer set search_path = public, app as $$
  select coalesce(array_agg(o.id), '{}') from orgs o where is_acct_manager(o.id) or is_org_reader(o.id) $$;
grant execute on function public.is_acct_manager(uuid) to authenticated;

-- Account managers read account health and SameDay service, and run the SameDay linking page.
do $$
declare d text;
begin
  d := pg_get_functiondef('public.account_health(uuid, text)'::regprocedure);
  if position('is_acct_manager' in d) = 0 then
    d := replace(d, 'elsif not (is_org_reader(p_org) or is_platform_admin())', 'elsif not (is_org_reader(p_org) or is_platform_admin() or is_acct_manager(p_org))');
    if position('is_acct_manager' in d) = 0 then raise exception 'account_health check not found'; end if;
    execute d;
  end if;
  d := pg_get_functiondef('public.account_service(uuid)'::regprocedure);
  if position('is_acct_manager' in d) = 0 then
    d := replace(d, 'or p_org = any(app.reader_org_ids()))', 'or p_org = any(app.reader_org_ids()) or is_acct_manager(p_org))');
    if position('is_acct_manager' in d) = 0 then raise exception 'account_service check not found'; end if;
    execute d;
  end if;
  d := pg_get_functiondef('public.account_links_refresh(uuid)'::regprocedure);
  if position('is_acct_manager' in d) = 0 then
    d := replace(d, 'if not (is_platform_admin() or p_org = any(app.admin_org_ids()))', 'if not (is_platform_admin() or is_acct_manager(p_org))');
    if position('is_acct_manager' in d) = 0 then raise exception 'account_links_refresh check not found'; end if;
    execute d;
  end if;
end $$;

drop policy if exists acct_mgr_rw on public.accounts;
create policy acct_mgr_rw on public.accounts for all
  using (org_id = any((select app.acct_org_ids())::uuid[])) with check (org_id = any((select app.acct_org_ids())::uuid[]));
drop policy if exists acct_mgr_rw on public.account_links;
create policy acct_mgr_rw on public.account_links for all
  using (org_id = any((select app.acct_org_ids())::uuid[])) with check (org_id = any((select app.acct_org_ids())::uuid[]));

-- ---------- CRM tables ----------
create or replace function app.crm_me() returns text language sql stable security definer set search_path = public, app as $$
  select coalesce((select full_name from memberships where user_id = auth.uid() and full_name is not null order by created_at limit 1),
                  (select split_part(email, '@', 1) from auth.users where id = auth.uid()), 'Hangr') $$;
create or replace function app.crm_stamp() returns trigger language plpgsql security definer set search_path = public, app as $$
begin
  if tg_op = 'INSERT' then new.created_by := auth.uid(); new.created_name := app.crm_me(); new.created_at := now();
  else new.created_by := old.created_by; new.created_name := old.created_name; new.created_at := old.created_at; end if;
  return new;
end $$;

create table if not exists public.crm_contacts (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.orgs(id) on delete cascade,
  contact_id text not null, name text not null, role_title text, phone text, email text, notes text, is_primary boolean not null default false,
  created_by uuid, created_name text, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table if not exists public.crm_problems (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.orgs(id) on delete cascade, contact_id text not null,
  type text not null default 'other' check (type in ('missing','damage','missed_pickup','late','quality','billing','other')),
  title text not null, detail text, owner text, due_date date,
  status text not null default 'open' check (status in ('open','resolved')),
  resolution text, resolved_at timestamptz, resolved_name text,
  source text not null default 'office' check (source in ('office','driver')), run_stop_id uuid unique,
  created_by uuid, created_name text, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table if not exists public.crm_notes (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.orgs(id) on delete cascade, contact_id text not null,
  problem_id uuid references public.crm_problems(id) on delete cascade,
  kind text not null default 'note' check (kind in ('note','call','email','visit','meeting')), body text not null,
  created_by uuid, created_name text, created_at timestamptz not null default now());
create table if not exists public.crm_followups (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references public.orgs(id) on delete cascade, contact_id text not null,
  due_date date not null, what text not null, owner text, done_at timestamptz, done_name text,
  created_by uuid, created_name text, created_at timestamptz not null default now());
create table if not exists public.crm_terms (
  org_id uuid not null references public.orgs(id) on delete cascade, contact_id text not null,
  pickup text, rates text, po text, minimum text, invoicing text, other text,
  updated_name text, updated_at timestamptz not null default now(), primary key (org_id, contact_id));
create table if not exists public.crm_driver_seen (
  run_stop_id uuid primary key, org_id uuid not null references public.orgs(id) on delete cascade,
  outcome text not null check (outcome in ('seen','problem')), problem_id uuid references public.crm_problems(id) on delete set null,
  by_name text, at timestamptz not null default now());
create index if not exists crm_problems_acct on public.crm_problems (org_id, contact_id, status);
create index if not exists crm_notes_acct on public.crm_notes (org_id, contact_id);
create index if not exists crm_followups_acct on public.crm_followups (org_id, contact_id) where done_at is null;
create index if not exists crm_contacts_acct on public.crm_contacts (org_id, contact_id);

do $$
declare t text;
begin
  foreach t in array array['crm_contacts','crm_problems','crm_notes','crm_followups','crm_terms','crm_driver_seen'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists crm_rw on public.%I', t);
    execute format('create policy crm_rw on public.%I for all using (org_id = any((select app.acct_org_ids())::uuid[])) with check (org_id = any((select app.acct_org_ids())::uuid[]))', t);
    execute format('drop policy if exists crm_read on public.%I', t);
    execute format('create policy crm_read on public.%I for select using (org_id = any((select app.reader_org_ids())::uuid[]))', t);
  end loop;
  foreach t in array array['crm_contacts','crm_problems','crm_notes','crm_followups'] loop
    execute format('drop trigger if exists crm_stamp on public.%I', t);
    execute format('create trigger crm_stamp before insert or update on public.%I for each row execute function app.crm_stamp()', t);
  end loop;
end $$;

-- Problems: stamp who resolved it and when; keep updated_at.
create or replace function app.crm_problem_touch() returns trigger language plpgsql security definer set search_path = public, app as $$
begin
  new.updated_at := now();
  if new.status = 'resolved' and old.status is distinct from 'resolved' then new.resolved_at := now(); new.resolved_name := app.crm_me(); end if;
  if new.status = 'open' then new.resolved_at := null; new.resolved_name := null; end if;
  return new;
end $$;
drop trigger if exists crm_problem_touch on public.crm_problems;
create trigger crm_problem_touch before update on public.crm_problems for each row execute function app.crm_problem_touch();
create or replace function app.crm_followup_touch() returns trigger language plpgsql security definer set search_path = public, app as $$
begin
  if new.done_at is not null and old.done_at is null then new.done_name := app.crm_me(); end if;
  if new.done_at is null then new.done_name := null; end if;
  return new;
end $$;
drop trigger if exists crm_followup_touch on public.crm_followups;
create trigger crm_followup_touch before update on public.crm_followups for each row execute function app.crm_followup_touch();
create or replace function app.crm_terms_touch() returns trigger language plpgsql security definer set search_path = public, app as $$
begin new.updated_at := now(); new.updated_name := app.crm_me(); return new; end $$;
drop trigger if exists crm_terms_touch on public.crm_terms;
create trigger crm_terms_touch before insert or update on public.crm_terms for each row execute function app.crm_terms_touch();

-- ---------- RPCs ----------
create or replace function app.crm_can_read(p_org uuid) returns boolean language sql stable security definer set search_path = public, app as $$
  select is_platform_admin() or is_acct_manager(p_org) or is_org_reader(p_org) $$;

-- Per account: open and overdue problems, follow-ups due, for the Account health list.
create or replace function public.crm_overview(p_org uuid) returns jsonb language plpgsql stable security definer set search_path = public, app as $$
declare t date := (now() at time zone 'Australia/Melbourne')::date; r jsonb;
begin
  if not app.crm_can_read(p_org) then raise exception 'Not allowed.'; end if;
  with p as (select contact_id, count(*) open, count(*) filter (where due_date < t) overdue from crm_problems where org_id = p_org and status = 'open' group by 1),
       f as (select contact_id, count(*) due from crm_followups where org_id = p_org and done_at is null and due_date <= t group by 1),
       d as (select l.contact_id, count(*) n from sameday.run_stops s join sameday.run_days rd on rd.id = s.run_day_id
               join account_links l on l.org_id = p_org and l.kind = 'stop' and l.status = 'confirmed' and l.ext_id = s.customer_id
              where s.status = 'issue' and rd.service_date >= t - 60 and not exists (select 1 from crm_driver_seen x where x.run_stop_id = s.id)
              group by 1),
       ids as (select contact_id from p union select contact_id from f union select contact_id from d)
  select coalesce(jsonb_agg(jsonb_build_object('contact_id', i.contact_id, 'open', coalesce(p.open, 0), 'overdue', coalesce(p.overdue, 0),
           'followups_due', coalesce(f.due, 0), 'driver_new', coalesce(d.n, 0))), '[]') into r
  from ids i left join p using (contact_id) left join f using (contact_id) left join d using (contact_id);
  return jsonb_build_object('today', t, 'rows', r,
    'followups_due', (select count(*) from crm_followups where org_id = p_org and done_at is null and due_date <= t),
    'driver_new', (select count(*) from sameday.run_stops s join sameday.run_days rd on rd.id = s.run_day_id
                    join sameday_orgs so on so.business_id = s.business_id and so.org_id = p_org
                   where s.status = 'issue' and rd.service_date >= t - 60 and not exists (select 1 from crm_driver_seen x where x.run_stop_id = s.id)));
end $$;

-- Driver issues from SameDay in the last p_days not yet reviewed (linked or not; unlinked ones can't be made a problem until linked).
create or replace function public.crm_driver_reports(p_org uuid, p_days int default 60) returns jsonb language plpgsql stable security definer set search_path = public, app as $$
declare t date := (now() at time zone 'Australia/Melbourne')::date; r jsonb;
begin
  if not app.crm_can_read(p_org) then raise exception 'Not allowed.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('run_stop_id', s.id, 'date', rd.service_date, 'customer', coalesce(c.name, s.customer_name),
      'reason', s.issue_reason, 'note', s.issue_note, 'marked_at', s.marked_at, 'contact_id', l.contact_id, 'account', a.name) order by rd.service_date desc, s.marked_at desc), '[]') into r
  from sameday.run_stops s join sameday.run_days rd on rd.id = s.run_day_id
  join sameday_orgs so on so.business_id = s.business_id and so.org_id = p_org
  left join sameday.customers c on c.id = s.customer_id
  left join account_links l on l.org_id = p_org and l.kind = 'stop' and l.status = 'confirmed' and l.ext_id = s.customer_id
  left join accounts a on a.org_id = p_org and a.contact_id = l.contact_id
  where s.status = 'issue' and rd.service_date >= t - p_days and not exists (select 1 from crm_driver_seen x where x.run_stop_id = s.id);
  return r;
end $$;

-- Mark a driver report seen, or make it a problem on its linked account.
create or replace function public.crm_driver_review(p_run_stop uuid, p_outcome text, p_problem jsonb default null) returns uuid
language plpgsql security definer set search_path = public, app as $$
declare o uuid; acct text; pid uuid; s record;
begin
  select so.org_id, l.contact_id, rs.issue_reason, rs.issue_note, rd.service_date, coalesce(c.name, rs.customer_name) cname into s
    from sameday.run_stops rs join sameday.run_days rd on rd.id = rs.run_day_id join sameday_orgs so on so.business_id = rs.business_id
    left join sameday.customers c on c.id = rs.customer_id
    left join account_links l on l.org_id = so.org_id and l.kind = 'stop' and l.status = 'confirmed' and l.ext_id = rs.customer_id
   where rs.id = p_run_stop;
  if s.org_id is null or not is_acct_manager(s.org_id) then raise exception 'Not allowed.'; end if;
  if p_outcome = 'problem' then
    if s.contact_id is null then raise exception 'Link this SameDay customer to its Xero account first (Accounts > Link SameDay customers).'; end if;
    insert into crm_problems (org_id, contact_id, type, title, detail, owner, due_date, source, run_stop_id)
    values (s.org_id, s.contact_id, coalesce(p_problem->>'type', case when s.issue_reason = 'nothing_ready' then 'missed_pickup' else 'other' end),
      coalesce(nullif(p_problem->>'title', ''), 'Driver report, ' || s.cname || ', ' || to_char(s.service_date, 'DD Mon')),
      coalesce(nullif(p_problem->>'detail', ''), concat_ws('. ', replace(s.issue_reason, '_', ' '), s.issue_note)),
      coalesce(nullif(p_problem->>'owner', ''), (select owner from accounts where org_id = s.org_id and contact_id = s.contact_id)),
      nullif(p_problem->>'due_date', '')::date, 'driver', p_run_stop)
    returning id into pid;
  elsif p_outcome <> 'seen' then raise exception 'Unknown outcome.'; end if;
  insert into crm_driver_seen (run_stop_id, org_id, outcome, problem_id, by_name) values (p_run_stop, s.org_id, p_outcome, pid, app.crm_me())
  on conflict (run_stop_id) do update set outcome = excluded.outcome, problem_id = coalesce(excluded.problem_id, crm_driver_seen.problem_id), by_name = excluded.by_name, at = now();
  return pid;
end $$;

-- One account's timeline: notes, problems, follow-ups, SameDay driver reports and skips, weekly visits and weekly sales.
create or replace function public.crm_timeline(p_org uuid, p_contact text, p_days int default 182) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare t date := (now() at time zone 'Australia/Melbourne')::date; r jsonb;
begin
  if not app.crm_can_read(p_org) then raise exception 'Not allowed.'; end if;
  with lk as (select ext_id from account_links where org_id = p_org and contact_id = p_contact and kind = 'stop' and status = 'confirmed'),
  ev as (
    select n.created_at at, 'note' k, n.kind sub, case when n.problem_id is null then null else (select title from crm_problems where id = n.problem_id) end title, n.body detail, n.created_name who
      from crm_notes n where n.org_id = p_org and n.contact_id = p_contact and n.created_at >= t - p_days
    union all select p.created_at, 'problem', p.type, p.title, p.detail, p.created_name from crm_problems p where p.org_id = p_org and p.contact_id = p_contact and p.created_at >= t - p_days
    union all select p.resolved_at, 'resolved', p.type, p.title, p.resolution, p.resolved_name from crm_problems p where p.org_id = p_org and p.contact_id = p_contact and p.resolved_at >= t - p_days
    union all select f.done_at, 'followup_done', null, f.what, null, f.done_name from crm_followups f where f.org_id = p_org and f.contact_id = p_contact and f.done_at >= t - p_days
    union all select coalesce(s.marked_at, rd.service_date::timestamptz), case s.status when 'issue' then 'driver_issue' else 'driver_skip' end, s.issue_reason,
                     s.customer_name, concat_ws('. ', s.issue_note, s.skipped_reason), null
      from sameday.run_stops s join sameday.run_days rd on rd.id = s.run_day_id join lk on lk.ext_id = s.customer_id
     where s.status in ('issue','skipped') and rd.service_date >= t - p_days
    union all select (w + 1)::timestamptz - interval '1 second', 'visits', null, n || ' visit' || case when n = 1 then '' else 's' end || ' done', null, null from (
      select (date_trunc('week', rd.service_date) + interval '6 days')::date w, count(*) n from sameday.run_stops s join sameday.run_days rd on rd.id = s.run_day_id
        join lk on lk.ext_id = s.customer_id where s.status = 'done' and rd.service_date >= t - p_days and s.kind = 'customer' group by 1) v
    union all select (week_end + 1)::timestamptz - interval '2 second', 'sales', stream, null, round(sum(amount))::text, null
      from fin_account_weekly where org_id = p_org and contact_id = p_contact and week_end >= t - p_days group by week_end, stream having sum(amount) <> 0
  )
  select coalesce(jsonb_agg(jsonb_build_object('at', at, 'kind', k, 'sub', sub, 'title', title, 'detail', detail, 'who', who) order by at desc), '[]') into r from ev where at is not null;
  return r;
end $$;

-- For the Monday email (loader key): open problems and follow-ups due, by owner.
create or replace function public.crm_monday(p_org uuid, p_key text) returns jsonb language plpgsql stable security definer set search_path = public, app as $$
declare t date := (now() at time zone 'Australia/Melbourne')::date;
begin
  perform app.check_upload(p_org, p_key);
  return jsonb_build_object(
    'problems', (select coalesce(jsonb_agg(jsonb_build_object('account', a.name, 'title', p.title, 'type', p.type, 'owner', p.owner, 'due', p.due_date,
                  'age', t - (p.created_at at time zone 'Australia/Melbourne')::date, 'overdue', p.due_date < t) order by p.due_date nulls last, p.created_at), '[]')
                 from crm_problems p left join accounts a on a.org_id = p.org_id and a.contact_id = p.contact_id where p.org_id = p_org and p.status = 'open'),
    'followups', (select coalesce(jsonb_agg(jsonb_build_object('account', a.name, 'what', f.what, 'owner', f.owner, 'due', f.due_date) order by f.due_date), '[]')
                 from crm_followups f left join accounts a on a.org_id = f.org_id and a.contact_id = f.contact_id where f.org_id = p_org and f.done_at is null and f.due_date <= t + 7),
    'driver_new', (select count(*) from sameday.run_stops s join sameday.run_days rd on rd.id = s.run_day_id join sameday_orgs so on so.business_id = s.business_id and so.org_id = p_org
                   where s.status = 'issue' and rd.service_date >= t - 60 and not exists (select 1 from crm_driver_seen x where x.run_stop_id = s.id)));
end $$;

revoke all on function public.crm_overview(uuid), public.crm_driver_reports(uuid, int), public.crm_driver_review(uuid, text, jsonb),
  public.crm_timeline(uuid, text, int), public.crm_monday(uuid, text) from public, anon;
grant execute on function public.crm_overview(uuid), public.crm_driver_reports(uuid, int), public.crm_driver_review(uuid, text, jsonb),
  public.crm_timeline(uuid, text, int) to authenticated;
grant execute on function public.crm_monday(uuid, text) to anon, authenticated;
