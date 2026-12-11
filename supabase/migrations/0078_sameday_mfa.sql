-- SameDay office access needs the authenticator code, same rule as Hangr Ops (David, 11 Dec 2026).
create or replace function sameday.is_admin(p_business_id uuid default null)
returns boolean language sql stable security definer set search_path to 'sameday', 'extensions', 'pg_temp' as $$
  select app.mfa_ok() and exists (select 1 from sameday.admins a where a.user_id = auth.uid()
     and a.role in ('owner','admin') and (p_business_id is null or a.business_id = p_business_id));
$$;
create or replace function sameday.is_staff(p_business_id uuid default null)
returns boolean language sql stable security definer set search_path to 'sameday', 'extensions', 'pg_temp' as $$
  select app.mfa_ok() and exists (select 1 from sameday.admins a where a.user_id = auth.uid()
     and a.role in ('owner','admin','staff') and (p_business_id is null or a.business_id = p_business_id));
$$;
create or replace function sameday.can_count(p_business_id uuid default null)
returns boolean language sql stable security definer set search_path to 'sameday', 'extensions', 'pg_temp' as $$
  select app.mfa_ok() and exists (select 1 from sameday.admins a where a.user_id = auth.uid()
     and (p_business_id is null or a.business_id = p_business_id));
$$;
-- my_access tells the page whether to ask for the code; the role is only given once the code is in.
create or replace function sameday.my_access()
returns jsonb language sql stable security definer set search_path to 'sameday', 'extensions', 'pg_temp' as $$
  select case when not app.mfa_ok() then
           jsonb_build_object('role', null, 'is_admin', false, 'mfa_needed', true,
             'has_access', exists (select 1 from sameday.admins a where a.user_id = auth.uid()))
         else coalesce(
           (select jsonb_build_object('role', a.role, 'business_id', a.business_id,
                                      'is_admin', a.role in ('owner','admin'), 'mfa_needed', false)
              from sameday.admins a where a.user_id = auth.uid() limit 1),
           jsonb_build_object('role', null, 'is_admin', false, 'mfa_needed', false)) end;
$$;
create or replace function sameday.admin_set_role(p_user_id uuid, p_role text)
returns void language plpgsql security definer set search_path to 'sameday', 'extensions', 'pg_temp' as $$
declare v_biz uuid;
begin
  select id into v_biz from sameday.businesses where slug = 'mdc';
  if not app.mfa_ok() or not exists (select 1 from sameday.admins a
                  where a.user_id = auth.uid() and a.business_id = v_biz and a.role = 'owner') then
    raise exception 'Only an owner can change access levels.' using errcode = '42501';
  end if;
  if p_role not in ('owner','admin','staff','factory') then
    raise exception 'Unknown access level.' using errcode = 'P0001';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'You cannot change your own access level.' using errcode = 'P0001';
  end if;
  update sameday.admins set role = p_role where user_id = p_user_id and business_id = v_biz;
end $$;
-- Invite hook: a confirmed sign-up with a SameDay invite gets its access. The old
-- "first account becomes owner" branch is dropped: this database already has its owner.
create or replace function sameday.grant_admin_on_confirm()
returns trigger language plpgsql security definer set search_path to 'sameday', 'extensions', 'pg_temp' as $$
declare v_inv record; v_biz uuid;
begin
  if new.email is null or new.email_confirmed_at is null then return new; end if;
  select id into v_biz from sameday.businesses where slug = 'mdc';
  if v_biz is null then return new; end if;
  select * into v_inv from sameday.invites where lower(email) = lower(new.email) and business_id = v_biz;
  if v_inv.email is not null then
    insert into sameday.admins (user_id, business_id, full_name, role)
    values (new.id, v_biz, coalesce(v_inv.full_name, split_part(new.email, '@', 1)), v_inv.role)
    on conflict (user_id, business_id) do update set role = excluded.role;
    update sameday.invites set accepted_at = now() where lower(email) = lower(new.email) and accepted_at is null;
  end if;
  return new;
end $$;
revoke execute on function sameday.grant_admin_on_confirm() from public, anon, authenticated;
drop trigger if exists sameday_grant_on_confirm on auth.users;
create trigger sameday_grant_on_confirm after insert or update of email_confirmed_at on auth.users
  for each row execute function sameday.grant_admin_on_confirm();
