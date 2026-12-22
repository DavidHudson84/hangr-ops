-- Replies list says when the number is already on the opt-out list, so the VA isn't asked to stop it again.
create or replace function public.replies_list(p_org uuid, p_status text default 'open'::text, p_limit integer default 200)
 returns jsonb language sql stable security definer set search_path to 'public', 'app'
as $function$
  select case when app.can_run_draw(p_org) or can_see_org(p_org) then (
    select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'received_at', r.received_at, 'from', r.from_mobile, 'body', r.body,
      'kind', r.kind, 'status', r.status, 'note', r.note, 'handled_at', r.handled_at, 'customer_id', r.customer_id,
      'customer', c.full_name, 'store', s.name, 'last_order', c.last_order,
      'our_text', x.body, 'our_text_at', x.sent_at, 'our_template', x.template_key,
      'dnc', exists (select 1 from do_not_contact d where d.org_id = r.org_id and d.customer_id = r.customer_id),
      'opted_out', exists (select 1 from sms_suppression o where o.org_id = r.org_id and o.mobile = r.from_mobile))
      order by r.received_at desc), '[]')
    from (select * from sms_replies where org_id = p_org and (p_status = 'all' or status = p_status)
           order by received_at desc limit p_limit) r
    left join customers c on c.id = r.customer_id left join stores s on s.id = coalesce(r.store_id, c.store_id)
    left join sms_sends x on x.id = r.last_send_id)
  else '[]'::jsonb end $function$;
