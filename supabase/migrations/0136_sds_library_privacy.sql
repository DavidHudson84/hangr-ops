-- 0136 SDS library privacy (David, 18 Dec 2026: "No, keep it private", plan decision 19).
-- Clients see the library and their own register only; nothing they can read gives other clients away.
-- Library products: signed-in logins read only the product facts, not notes or who last changed it.
revoke select on sds.products from authenticated;
grant select (id, supplier_id, name, slug, aliases, used_for, category, status, current_version_id, created_at, updated_at)
  on sds.products to authenticated;

create or replace function sds.product_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if not (sameday.is_staff() or sds.can_admin()) then raise exception 'not allowed'; end if;
  return (select jsonb_build_object(
      'product', case when sds.can_admin() then to_jsonb(p) else to_jsonb(p) - 'notes' - 'updated_by' end, 'supplier', s.name,
      'current', (select to_jsonb(v) - 'extracted' - 'source_ref' - 'reviewed_by' - 'review_note'
                  from sds.versions v where v.id = p.current_version_id),
      'versions', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'issued', v.issued,
          'file_path', v.file_path, 'review_status', v.review_status, 'superseded_at', v.superseded_at)
          order by v.issued desc nulls last, v.created_at desc)
        from sds.versions v where v.product_id = p.id and (v.review_status = 'approved' or sds.can_admin())), '[]'))
    from sds.products p join sds.suppliers s on s.id = p.supplier_id where p.id = p_id);
end $$;
