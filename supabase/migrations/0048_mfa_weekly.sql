-- 0048: the authenticator code is asked for again once a week on each device.
-- A session's two-factor counts for 7 days from the last time the code was entered on it.
create or replace function app.mfa_fresh() returns boolean
language sql stable security definer set search_path = public, app, auth as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2' and exists (
    select 1 from auth.mfa_amr_claims c
    where c.session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid
      and c.authentication_method = 'totp' and c.updated_at > now() - interval '7 days') $$;

create or replace function app.mfa_ok() returns boolean
language sql stable security definer set search_path = public, app as $$
  select app.mfa_fresh() or not coalesce((select require_mfa from app.security_settings where id = 1), true) $$;

create or replace function public.mfa_fresh() returns boolean
language sql stable security definer set search_path = public, app as $$ select app.mfa_fresh() $$;
revoke all on function public.mfa_fresh() from public;
grant execute on function public.mfa_fresh() to authenticated;
