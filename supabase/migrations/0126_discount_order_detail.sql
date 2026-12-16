-- Discount checks drill-down (17 Dec 2026): everything about one order for the order page
-- (#/marketing/checks/order/<receipt>): its discounts and flags, the services on it as taken in,
-- the customer, their orders in the 180 days before, and other discounts they've had in the last year.
create or replace function public.discount_order(p_org uuid, p_receipt text)
returns jsonb language sql stable security definer set search_path = public, app as $$
  with v as (select * from v_discount_checks where org_id = p_org and receipt = p_receipt),
  c as (select (select customer_id from v where customer_id is not null limit 1) id, (select min(start_date) from v) d)
  select case when not is_org_reader(p_org) then null else jsonb_build_object(
    'receipt', p_receipt,
    'discounts', (select coalesce(jsonb_agg(jsonb_build_object('discount_name', v.discount_name, 'discount', v.discount, 'sales', v.sales, 'pieces', v.pieces,
        'full_price', v.full_price, 'pct', round(v.pct * 100, 1), 'purpose', v.purpose, 'max_pct', v.max_pct, 'max_amount', v.max_amount,
        'expected_pct', v.expected_pct, 'min_order', v.min_order, 'min_gap_days', v.min_gap_days, 'order_no', v.order_no, 'store', st.name,
        'date', v.start_date, 'status', v.status, 'employee', v.employee, 'period_end', v.period_end, 'intake_discount', v.intake_discount,
        'intake_known', v.intake_known, 'taken_by', v.taken_by, 'collected_by', v.collected_by, 'prev_order', v.prev_order, 'flags', v.flags,
        'outcome', r.outcome, 'note', r.note, 'reviewed_by', r.reviewed_email, 'reviewed_at', r.reviewed_at) order by v.discount desc), '[]')
      from v join stores st on st.id = v.store_id left join discount_reviews r on r.receipt = v.receipt and r.discount_name = v.discount_name),
    'services', (select coalesce(jsonb_agg(jsonb_build_object('service', o.service, 'sales', o.sales, 'pieces', o.pieces, 'discount', o.discount,
        'date', o.order_date, 'time', o.order_time, 'status', o.status, 'taken_by', o.employee, 'collected_by', o.pickup_employee) order by o.sales desc), '[]')
      from order_lines o where o.org_id = p_org and o.receipt = p_receipt),
    'customer', (select jsonb_build_object('id', cu.id, 'name', cu.full_name) from customers cu, c where cu.id = c.id),
    'orders_before', (select coalesce(jsonb_agg(jsonb_build_object('date', co.order_date, 'store', st.name, 'sales', co.sales, 'pieces', co.pieces, 'status', co.status) order by co.order_date desc), '[]')
      from customer_orders co join stores st on st.id = co.store_id, c
     where co.customer_id = c.id and co.order_date between c.d - 180 and c.d),
    'other_discounts', (select coalesce(jsonb_agg(jsonb_build_object('receipt', x.receipt, 'order_no', x.order_no, 'date', x.start_date, 'discount_name', x.discount_name,
        'discount', x.discount, 'employee', x.employee, 'flags', x.flags) order by x.start_date desc), '[]')
      from v_discount_checks x, c where x.org_id = p_org and x.customer_id = c.id and x.receipt <> p_receipt and x.start_date between c.d - 365 and c.d + 60)
  ) end $$;
revoke all on function public.discount_order(uuid, text) from public, anon;
grant execute on function public.discount_order(uuid, text) to authenticated;
