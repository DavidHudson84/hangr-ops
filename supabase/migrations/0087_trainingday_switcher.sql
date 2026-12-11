-- TrainingDay in the app switcher. Until staff launch (January 2027) only Ops admins and view-only
-- logins see it; set training.settings.live to show it to everyone with a linked person.
create table if not exists training.settings (id int primary key default 1 check (id = 1), live boolean not null default false);
insert into training.settings (id) values (1) on conflict do nothing;
alter table training.settings enable row level security;
revoke all on training.settings from public, anon, authenticated;

create or replace function public.my_hangr_apps() returns jsonb
language sql stable security definer set search_path to 'public', 'pg_temp' as $function$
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
    union all
    select 4, jsonb_build_object('app','consultant','name','Hangr Consultant','url','https://hangr.au/app/')
     where coalesce((select live from consultant.settings where id = 1), false)
       and exists (select 1 from consultant.memberships c where c.user_id = auth.uid())
    union all
    select 5, jsonb_build_object('app','trainingday','name','TrainingDay','url','https://trainingday.hangr.au/')
     where public.is_platform_admin()
        or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.role in ('org_admin','viewer'))
        or (coalesce((select live from training.settings where id = 1), false)
            and exists (select 1 from public.person_logins l where l.external_id = auth.uid()::text))
  ) x;
$function$;
