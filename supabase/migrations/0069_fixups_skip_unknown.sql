-- 0069 (1 Dec 2026): customer_fixups leaves out walk-in placeholder accounts ("UNKNOWN, ALBERT PARK")
do $$ declare d text := pg_get_functiondef('public.customer_fixups(uuid)'::regprocedure);
begin
  d := replace(d, 'where c.org_id = p_org and not c.is_commercial and c.last_order > current_date - 365)',
                  'where c.org_id = p_org and not c.is_commercial and c.last_order > current_date - 365 and coalesce(c.full_name, '''') !~* ''^\s*unknown'')');
  execute d;
end $$;
