-- 0056 (30 Nov 2026): ingest_order_lines timed out on the w/e 29 Nov service file. The mobile match compared every line
-- with every customer (temp table without statistics, no index on au_mobile). Index it and analyse the temp table.
create index if not exists customers_au_mobile on public.customers (org_id, store_id, au_mobile(mobile));
do $$ declare d text; begin
  d := pg_get_functiondef('public.ingest_order_lines(uuid,jsonb,text)'::regprocedure);
  if position('analyze _l' in d) > 0 then return; end if;
  d := replace(d, '  delete from _l where store_id is null or coalesce(receipt,'''') = '''';',
                  '  delete from _l where store_id is null or coalesce(receipt,'''') = '''';' || chr(10) || '  analyze _l;');
  if position('analyze _l' in d) = 0 then raise exception 'ingest_order_lines text not as expected'; end if;
  execute d;
end $$;
update uploads set status = 'failed', notes = 'timed out before loading (fixed in 0056); upload the file again', finished_at = now()
 where status = 'open' and rows_in = 0 and kind = 'services' and date_to = '2026-11-29';
