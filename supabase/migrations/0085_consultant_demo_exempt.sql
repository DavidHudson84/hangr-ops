-- The Main Street Dry Cleaners demo (made-up data, shown on a projector) doesn't ask for the
-- authenticator code. Every real business does, for owners, admins and managers.
alter table consultant.businesses add column if not exists mfa_exempt boolean not null default false;
update consultant.businesses set mfa_exempt = true where id = 'aba09c6c-577e-400a-9bc3-07ea39c8e754';
create or replace function consultant.my_access() returns jsonb language sql stable security definer
  set search_path = '' as $$
  select coalesce((select jsonb_build_object('business_id', m.business_id, 'role', m.role,
      'mfa_ok', app.mfa_ok(),
      'mfa_needed', m.role in ('owner','admin','manager') and not b.mfa_exempt and not app.mfa_ok())
    from consultant.memberships m join consultant.businesses b on b.id = m.business_id
    where m.user_id = auth.uid()), '{"business_id":null}'::jsonb) $$;
