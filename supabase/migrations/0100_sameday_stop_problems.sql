-- 0100 SameDay drivers report a problem at a stop for the office (single login step 6c CRM, 11 Dec 2026).
-- Separate from "Issue" (which says the stop wasn't done): a driver can do the stop and still report a
-- missing or damaged item, a complaint, or anything the office should follow up. Reports land in
-- Ops > Accounts > Driver reports next to the Issue stops; one click makes a problem on the linked account.
-- No foreign key into sameday.run_stops on purpose: sameday_move.py truncates and reloads that table.

create table if not exists sameday.stop_problems (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null, run_stop_id uuid not null, customer_id uuid, customer_name text,
  driver_id uuid, type text not null check (type in ('missing','damage','complaint','access','other')),
  note text, client_event_id uuid unique, created_at timestamptz not null default now());
create index if not exists stop_problems_stop on sameday.stop_problems (run_stop_id);
alter table sameday.stop_problems enable row level security;
revoke all on sameday.stop_problems from anon, authenticated;

create or replace function sameday.driver_report_problem(p_token text, p_run_stop_id uuid, p_type text, p_note text default null,
  p_client_event_id uuid default null) returns jsonb
language plpgsql security definer set search_path = sameday, extensions, pg_temp as $$
declare v_driver uuid; v_s record; v_id uuid;
begin
  v_driver := sameday.driver_from_token(p_token);
  if p_type not in ('missing','damage','complaint','access','other') then raise exception 'Pick what the problem is.' using errcode = 'P0001'; end if;
  if p_type = 'other' and coalesce(btrim(p_note), '') = '' then raise exception 'Say what the problem is.' using errcode = 'P0001'; end if;
  if p_client_event_id is not null and exists (select 1 from sameday.stop_problems where client_event_id = p_client_event_id) then
    return jsonb_build_object('ok', true); end if;
  select s.*, rd.driver_id as day_driver into v_s from sameday.run_stops s join sameday.run_days rd on rd.id = s.run_day_id where s.id = p_run_stop_id;
  if v_s.id is null then raise exception 'Stop not found' using errcode = 'P0001'; end if;
  if coalesce(v_s.assigned_driver_id, v_s.day_driver) <> v_driver then raise exception 'That stop is not on your run.' using errcode = '42501'; end if;
  insert into sameday.stop_problems (business_id, run_stop_id, customer_id, customer_name, driver_id, type, note, client_event_id)
  values (v_s.business_id, p_run_stop_id, v_s.customer_id,
          coalesce((select name from sameday.customers where id = v_s.customer_id), v_s.customer_name, v_s.label),
          v_driver, p_type, nullif(btrim(p_note), ''), p_client_event_id)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;
revoke all on function sameday.driver_report_problem(text, uuid, text, text, uuid) from public;
grant execute on function sameday.driver_report_problem(text, uuid, text, text, uuid) to anon, authenticated;

-- crm_driver_seen.run_stop_id and crm_problems.run_stop_id now hold either a run_stops id (an Issue stop) or a
-- stop_problems id (a driver report); both are uuids and never collide.
comment on column public.crm_driver_seen.run_stop_id is 'sameday.run_stops.id of an Issue stop, or sameday.stop_problems.id of a driver report';

create or replace function app.crm_driver_items(p_org uuid, p_days int) returns table (ref uuid, src text, d date, customer_id uuid, customer text,
  reason text, note text, at timestamptz, driver text)
language sql stable security definer set search_path = public, app as $$
  with t as (select (now() at time zone 'Australia/Melbourne')::date - p_days d0)
  select s.id, 'issue', rd.service_date, s.customer_id, coalesce(c.name, s.customer_name), s.issue_reason, s.issue_note, s.marked_at, dr.display_name
    from sameday.run_stops s join sameday.run_days rd on rd.id = s.run_day_id join sameday_orgs so on so.business_id = s.business_id and so.org_id = p_org
    left join sameday.customers c on c.id = s.customer_id left join sameday.drivers dr on dr.id = s.marked_by_driver_id, t
   where s.status = 'issue' and rd.service_date >= t.d0
  union all
  select p.id, 'report', rd.service_date, p.customer_id, p.customer_name, p.type, p.note, p.created_at, dr.display_name
    from sameday.stop_problems p join sameday.run_stops s on s.id = p.run_stop_id join sameday.run_days rd on rd.id = s.run_day_id
    join sameday_orgs so on so.business_id = p.business_id and so.org_id = p_org left join sameday.drivers dr on dr.id = p.driver_id, t
   where (p.created_at at time zone 'Australia/Melbourne')::date >= t.d0 $$;

create or replace function public.crm_driver_reports(p_org uuid, p_days int default 60) returns jsonb language plpgsql stable security definer set search_path = public, app as $$
declare r jsonb;
begin
  if not app.crm_can_read(p_org) then raise exception 'Not allowed.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('run_stop_id', i.ref, 'src', i.src, 'date', i.d, 'customer', i.customer, 'reason', i.reason, 'note', i.note,
      'marked_at', i.at, 'driver', i.driver, 'contact_id', l.contact_id, 'account', a.name) order by i.d desc, i.at desc), '[]') into r
  from app.crm_driver_items(p_org, p_days) i
  left join account_links l on l.org_id = p_org and l.kind = 'stop' and l.status = 'confirmed' and l.ext_id = i.customer_id
  left join accounts a on a.org_id = p_org and a.contact_id = l.contact_id
  where not exists (select 1 from crm_driver_seen x where x.run_stop_id = i.ref);
  return r;
end $$;

create or replace function public.crm_driver_review(p_run_stop uuid, p_outcome text, p_problem jsonb default null) returns uuid
language plpgsql security definer set search_path = public, app as $$
declare s record; pid uuid; o uuid;
begin
  select so.org_id into o from sameday.run_stops rs join sameday_orgs so on so.business_id = rs.business_id where rs.id = p_run_stop;
  if o is null then select so.org_id into o from sameday.stop_problems p join sameday_orgs so on so.business_id = p.business_id where p.id = p_run_stop; end if;
  if o is null or not is_acct_manager(o) then raise exception 'Not allowed.'; end if;
  select i.*, l.contact_id into s from app.crm_driver_items(o, 3650) i
    left join account_links l on l.org_id = o and l.kind = 'stop' and l.status = 'confirmed' and l.ext_id = i.customer_id
   where i.ref = p_run_stop;
  if p_outcome = 'problem' then
    if s.contact_id is null then raise exception 'Link this SameDay customer to its Xero account first (Accounts > Link SameDay customers).'; end if;
    insert into crm_problems (org_id, contact_id, type, title, detail, owner, due_date, source, run_stop_id)
    values (o, s.contact_id,
      coalesce(p_problem->>'type', case s.reason when 'nothing_ready' then 'missed_pickup' when 'missing' then 'missing' when 'damage' then 'damage' when 'complaint' then 'quality' else 'other' end),
      coalesce(nullif(p_problem->>'title', ''), 'Driver report, ' || s.customer || ', ' || to_char(s.d, 'DD Mon')),
      coalesce(nullif(p_problem->>'detail', ''), concat_ws('. ', initcap(replace(s.reason, '_', ' ')), s.note, case when s.driver is not null then 'Reported by ' || s.driver end)),
      coalesce(nullif(p_problem->>'owner', ''), (select owner from accounts where org_id = o and contact_id = s.contact_id)),
      nullif(p_problem->>'due_date', '')::date, 'driver', p_run_stop)
    returning id into pid;
  elsif p_outcome <> 'seen' then raise exception 'Unknown outcome.'; end if;
  insert into crm_driver_seen (run_stop_id, org_id, outcome, problem_id, by_name) values (p_run_stop, o, p_outcome, pid, app.crm_me())
  on conflict (run_stop_id) do update set outcome = excluded.outcome, problem_id = coalesce(excluded.problem_id, crm_driver_seen.problem_id), by_name = excluded.by_name, at = now();
  return pid;
end $$;

-- Overview, Monday counts and the timeline pick up driver reports too.
create or replace function public.crm_overview(p_org uuid) returns jsonb language plpgsql stable security definer set search_path = public, app as $$
declare t date := (now() at time zone 'Australia/Melbourne')::date; r jsonb; dn int;
begin
  if not app.crm_can_read(p_org) then raise exception 'Not allowed.'; end if;
  with nw as materialized (select i.* from app.crm_driver_items(p_org, 60) i where not exists (select 1 from crm_driver_seen x where x.run_stop_id = i.ref)),
       p as (select contact_id, count(*) open, count(*) filter (where due_date < t) overdue from crm_problems where org_id = p_org and status = 'open' group by 1),
       f as (select contact_id, count(*) due from crm_followups where org_id = p_org and done_at is null and due_date <= t group by 1),
       d as (select l.contact_id, count(*) n from nw i join account_links l on l.org_id = p_org and l.kind = 'stop' and l.status = 'confirmed' and l.ext_id = i.customer_id group by 1),
       ids as (select contact_id from p union select contact_id from f union select contact_id from d)
  select coalesce(jsonb_agg(jsonb_build_object('contact_id', i.contact_id, 'open', coalesce(p.open, 0), 'overdue', coalesce(p.overdue, 0),
           'followups_due', coalesce(f.due, 0), 'driver_new', coalesce(d.n, 0))), '[]'), (select count(*) from nw) into r, dn
  from ids i left join p using (contact_id) left join f using (contact_id) left join d using (contact_id);
  return jsonb_build_object('today', t, 'rows', r, 'driver_new', dn,
    'followups_due', (select count(*) from crm_followups where org_id = p_org and done_at is null and due_date <= t));
end $$;

-- Monday email: driver reports not yet reviewed, issues and reports alike.
do $$
declare d text := pg_get_functiondef('public.crm_monday(uuid, text)'::regprocedure);
begin
  d := regexp_replace(d, $r$'driver_new', \(select count\(\*\) from sameday\.run_stops.*?crm_driver_seen x where x\.run_stop_id = s\.id\)\)\)$r$,
       $r$'driver_new', (select count(*) from app.crm_driver_items(p_org, 60) i where not exists (select 1 from crm_driver_seen x where x.run_stop_id = i.ref)))$r$);
  if position('crm_driver_items' in d) = 0 then raise exception 'crm_monday driver count not found'; end if;
  execute d;
end $$;

-- Account timeline: driver reports alongside Issue and skipped stops.
do $$
declare d text := pg_get_functiondef('public.crm_timeline(uuid, text, int)'::regprocedure);
begin
  if position('stop_problems' in d) = 0 then
    d := replace(d, $a$    union all select (w + 1)::timestamptz$a$,
      $a$    union all select p.created_at, 'driver_report', p.type, p.customer_name, p.note, (select display_name from sameday.drivers where id = p.driver_id)
      from sameday.stop_problems p join lk on lk.ext_id = p.customer_id where p.created_at >= t - p_days
    union all select (w + 1)::timestamptz$a$);
    if position('stop_problems' in d) = 0 then raise exception 'crm_timeline anchor not found'; end if;
    execute d;
  end if;
end $$;
