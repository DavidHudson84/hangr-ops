-- 0134 SDS library: record an uploaded sheet (called by Edge Function sds-library with the service role).
-- The sds schema isn't exposed through the API, so the function reaches it through this public wrapper.
-- Resolves supplier (slug) and product (slug or name; created as awaiting_sds if new), refuses a file the
-- library already holds, and adds a PENDING version. Nothing goes live until David approves it.

create or replace function public.sds_upload_record(p jsonb)
returns jsonb language plpgsql security definer set search_path to 'sds', 'public', 'pg_temp' as $$
declare v_sup uuid; v_prod uuid; v_ver uuid; v_dup uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service role only'; end if;
  select id into v_dup from sds.versions where sha256 = p->>'sha256';
  if v_dup is not null then
    return jsonb_build_object('duplicate', true, 'version_id', v_dup);
  end if;
  select id into v_sup from sds.suppliers where slug = p->>'supplier';
  if v_sup is null then raise exception 'unknown supplier %', p->>'supplier'; end if;
  select id into v_prod from sds.products where supplier_id = v_sup
     and (slug = sds.slugify(p->>'product') or lower(name) = lower(p->>'product'));
  if v_prod is null then
    v_prod := sds.product_upsert(jsonb_build_object('supplier_id', v_sup, 'name', p->>'product', 'by', 'upload'));
  end if;
  v_ver := sds.version_add(jsonb_build_object('product_id', v_prod) || (p - 'supplier' - 'product'));
  return jsonb_build_object('duplicate', false, 'product_id', v_prod, 'version_id', v_ver);
end $$;
revoke all on function public.sds_upload_record(jsonb) from public, anon, authenticated;
grant execute on function public.sds_upload_record(jsonb) to service_role;

-- If the file couldn't be stored, take the pending version back out (pending only, never an approved one).
create or replace function public.sds_upload_record_undo(p_version uuid)
returns void language plpgsql security definer set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service role only'; end if;
  delete from sds.versions where id = p_version and review_status = 'pending';
end $$;
revoke all on function public.sds_upload_record_undo(uuid) from public, anon, authenticated;
grant execute on function public.sds_upload_record_undo(uuid) to service_role;
