-- Single login step 3 (11 Dec 2026): the app switcher. Lists only the Hangr apps this
-- login can open (David's choice), from each app's own access table. Nothing else is revealed.
create or replace function public.my_hangr_apps()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(a order by ord), '[]') from (
    select 1 ord, jsonb_build_object('app','ops','name','Hangr Ops','url','https://ops.hangr.au/') a
     where exists (select 1 from public.memberships m where m.user_id = auth.uid())
        or public.is_platform_admin()
    union all
    select 2, jsonb_build_object('app','sameday','name','SameDay','url','https://sameday.hangr.au/admin/')
     where exists (select 1 from sameday.admins s where s.user_id = auth.uid() and s.role in ('owner','admin','staff'))
    union all
    select 3, jsonb_build_object('app','lab','name','Hangr Lab','url','https://lab.hangr.au/')
     where exists (select 1 from public.lab_members l where l.user_id = auth.uid())
  ) x;
$$;
revoke execute on function public.my_hangr_apps() from public, anon;
grant execute on function public.my_hangr_apps() to authenticated;

-- SameDay shows in the switcher only once it has switched over (set by sameday_move.py finish).
create table if not exists sameday.flags (key text primary key, value boolean not null default false, updated_at timestamptz not null default now());
alter table sameday.flags enable row level security;
revoke all on sameday.flags from anon, authenticated;
insert into sameday.flags (key, value) values ('live_on_hangr', false) on conflict do nothing;
create or replace function public.my_hangr_apps()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(a order by ord), '[]') from (
    select 1 ord, jsonb_build_object('app','ops','name','Hangr Ops','url','https://ops.hangr.au/') a
     where exists (select 1 from public.memberships m where m.user_id = auth.uid())
        or public.is_platform_admin()
    union all
    select 2, jsonb_build_object('app','sameday','name','SameDay','url','https://sameday.hangr.au/admin/')
     where coalesce((select value from sameday.flags where key = 'live_on_hangr'), false)
       and exists (select 1 from sameday.admins s where s.user_id = auth.uid() and s.role in ('owner','admin','staff'))
    union all
    select 3, jsonb_build_object('app','lab','name','Hangr Lab','url','https://lab.hangr.au/')
     where exists (select 1 from public.lab_members l where l.user_id = auth.uid())
  ) x;
$$;
revoke execute on function public.my_hangr_apps() from public, anon;
grant execute on function public.my_hangr_apps() to authenticated;
