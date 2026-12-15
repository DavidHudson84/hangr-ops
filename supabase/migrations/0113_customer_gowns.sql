-- Hangr Ops customer page: a "Wedding gowns" card (16 Dec 2026). Gowns from WeddingDay for one POS customer,
-- matched on the linked customer or the same mobile. Same visibility as the customer row itself
-- (visible stores or a reader of the business), plus the authenticator code. No prices or staff names.
create or replace function public.customer_gowns(p_customer uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c public.customers; v_url text;
begin
  if auth.uid() is null or not app.mfa_ok() then raise exception 'Sign in first.' using errcode = '28000'; end if;
  select * into c from public.customers where id = p_customer;
  if c.id is null or not (c.store_id in (select public.visible_store_ids()) or c.org_id = any ((select app.reader_org_ids())::uuid[])) then
    return '[]';
  end if;
  select public_url into v_url from wd.settings where org_id = c.org_id;
  if v_url is null then return '[]'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'no', g.no, 'stage', g.stage, 'service', g.service_name,
      'store', st.name, 'booked', g.created_at, 'due', g.due_date, 'fulfil', g.fulfil, 'wedding', g.wedding_date,
      'docket', g.docket, 'hold', g.hold_reason, 'cancelled', g.cancelled_at is not null,
      'overdue', g.due_date < wd.today() and g.stage not in ('ready','collected') and g.cancelled_at is null,
      'url', v_url || '#/g/' || g.id) order by g.created_at desc), '[]')
    from wd.gowns g left join public.stores st on st.id = g.store_id
   where g.org_id = c.org_id
     and (g.customer_id = c.id or (public.au_mobile(c.mobile) is not null and public.au_mobile(g.mobile) = public.au_mobile(c.mobile))));
end $$;
revoke all on function public.customer_gowns(uuid) from public, anon;
grant execute on function public.customer_gowns(uuid) to authenticated;
