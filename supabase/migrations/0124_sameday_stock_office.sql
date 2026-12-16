-- SameDay stock (16 Dec 2026), office fixes: the office branch of _stock_actor checked is_staff() with no
-- business (there is only is_staff(uuid)); and the office needs every active crew member, with their stock
-- place and role, for Stock > People (the crew table has no read policy, so it goes through a function).

create or replace function sameday._stock_actor(p_token text)
returns table (biz uuid, crew_id uuid, user_id uuid, name text, role text, location_id uuid)
language plpgsql security definer set search_path = 'sameday','extensions','pg_temp' as $$
declare v uuid;
begin
  if p_token is not null and p_token <> '' then
    v := sameday.crew_from_token(p_token);
    return query select c.business_id, c.id, null::uuid, c.display_name,
      coalesce(c.stock_role, 'none'), c.stock_location_id from sameday.crew c where c.id = v;
    return;
  end if;
  return query select a.business_id, null::uuid, a.user_id,
      coalesce(a.full_name, split_part((select u.email from auth.users u where u.id = a.user_id), '@', 1))::text, 'office'::text, null::uuid
    from sameday.admins a where a.user_id = auth.uid() and sameday.is_staff(a.business_id)
    order by a.created_at limit 1;
  if not found then raise exception 'Sign in again.' using errcode = '28000'; end if;
end $$;
revoke all on function sameday._stock_actor(text) from public, anon, authenticated;

create or replace function sameday.stock_crew_admin() returns jsonb
language plpgsql security definer set search_path = 'sameday','extensions','pg_temp' as $$
declare a record;
begin
  select * into a from sameday._stock_actor(null);
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.display_name, 'team', c.team,
      'has_pin', c.pin_hash is not null, 'role', c.stock_role, 'location_id', c.stock_location_id) order by c.display_name)
    from sameday.crew c where c.business_id = a.biz and c.is_active), '[]');
end $$;
grant execute on function sameday.stock_crew_admin() to authenticated;
