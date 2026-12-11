-- Removing someone from a Consultant business used to delete their login outright. In the
-- shared Hangr database that login may also open Ops, Lab or SameDay, so it's deleted only
-- when Consultant was the only thing it opened.
create or replace function consultant.login_used_elsewhere(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.memberships where user_id = p_user)
      or exists (select 1 from public.platform_admins where user_id = p_user)
      or exists (select 1 from public.lab_members where user_id = p_user)
      or exists (select 1 from sameday.admins where user_id = p_user) $$;
revoke execute on function consultant.login_used_elsewhere(uuid) from public, anon, authenticated;
grant execute on function consultant.login_used_elsewhere(uuid) to service_role;
