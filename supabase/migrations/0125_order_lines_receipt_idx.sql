-- Marketing report, Discount checks and Discount report timed out (17 Dec 2026).
-- v_discount_checks looks up order_lines by receipt alone; the primary key
-- starts with org_id, so each of ~1,800 discount lines scanned all ~190k
-- order lines. Index receipt on its own.
create index if not exists order_lines_receipt on public.order_lines (receipt);
analyze public.order_lines;
