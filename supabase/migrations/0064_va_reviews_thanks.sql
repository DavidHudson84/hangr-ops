-- 0064: the VA (Huward) logs Google reviews as they come in, matches the reviewer to a customer,
-- and for 3 stars and up can send them a thank-you text (template review_thanks, not marketing,
-- opt-outs still respected, once per customer per 180 days).
alter table reviews_log add column if not exists reviewer_name text;
alter table reviews_log add column if not exists review_date date;
alter table reviews_log add column if not exists thanks_status text;   -- queued / suppressed / no_mobile / skipped ...

create policy va_read on reviews_log for select
  using (org_id = any((select app.va_org_ids())::uuid[]));

-- find the customer behind a Google reviewer name. Returns masked mobiles only.
create or replace function public.review_match(p_org uuid, p_store uuid, p_q text)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'app' as $$
declare toks text[];
begin
  if not app.can_run_draw(p_org) then raise exception 'not allowed'; end if;
  toks := array(select t from unnest(regexp_split_to_array(lower(trim(coalesce(p_q, ''))), '[^a-z0-9]+')) t where length(t) >= 1);
  if coalesce(array_length(toks, 1), 0) = 0 or length(array_to_string(toks, '')) < 2 then return '[]'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', full_name, 'store', store, 'mobile', mob,
                   'last_order', last_order, 'asked', asked) order by rnk desc, last_order desc nulls last), '[]')
    from (
      select c.id, c.full_name, s.name store, c.last_order,
             case when c.mobile is null then null else '…' || right(regexp_replace(c.mobile, '[^0-9]', '', 'g'), 3) end mob,
             a.asked,
             (case when c.store_id = p_store then 2 else 0 end) + (case when a.asked then 3 else 0 end) rnk
        from customers c join stores s on s.id = c.store_id
        cross join lateral (select exists (select 1 from sms_sends x where x.customer_id = c.id and x.template_key = 'review_request'
                              and x.status in ('sent','delivered') and x.created_at > now() - interval '60 days') asked) a
       where c.org_id = p_org and not c.is_commercial
         and (select bool_and(lower(coalesce(c.full_name, '')) ~ ('(^|[^a-z])' || t)) from unnest(toks) t)
       order by rnk desc, c.last_order desc nulls last
       limit 12) z);
end $$;
grant execute on function public.review_match(uuid, uuid, text) to authenticated;

-- log a review; optionally thank the customer by text (3+ stars, customer matched)
create or replace function public.review_log(p_org uuid, p_store uuid, p_rating int, p_reviewer text, p_review_date date,
  p_link text, p_notes text, p_customer uuid, p_thank boolean)
returns jsonb language plpgsql security definer set search_path to 'public', 'app' as $$
declare rid uuid; st text; sname text;
begin
  if not app.can_run_draw(p_org) then raise exception 'not allowed'; end if;
  if p_rating not between 1 and 5 then raise exception 'stars must be 1 to 5'; end if;
  if not exists (select 1 from stores where id = p_store and org_id = p_org) then raise exception 'unknown store'; end if;
  if p_customer is not null and not exists (select 1 from customers where id = p_customer and org_id = p_org) then raise exception 'unknown customer'; end if;
  if p_link is not null and p_link <> '' and p_link !~ '^https://' then raise exception 'The link must start with https://'; end if;
  insert into reviews_log(org_id, store_id, customer_id, rating, link, notes, logged_by, reviewer_name, review_date)
  values (p_org, p_store, p_customer, p_rating, nullif(trim(p_link), ''), nullif(trim(p_notes), ''), auth.uid(),
          nullif(trim(p_reviewer), ''), coalesce(p_review_date, (now() at time zone 'Australia/Melbourne')::date))
  returning id into rid;
  if p_thank then
    if p_rating < 3 then st := 'skipped: under 3 stars';
    elsif p_customer is null then st := 'skipped: no customer matched';
    elsif exists (select 1 from sms_sends where customer_id = p_customer and template_key = 'review_thanks'
                   and created_at > now() - interval '180 days') then st := 'skipped: thanked in the last 6 months';
    else
      select name into sname from stores where id = p_store;
      st := app.queue_sms(p_org, p_customer, 'review_thanks', null, 'review', false, null, null,
                          jsonb_build_object('review_store', sname), false);
    end if;
    update reviews_log set thanks_status = st where id = rid;
  end if;
  return jsonb_build_object('id', rid, 'thanks', st);
end $$;
grant execute on function public.review_log(uuid, uuid, int, text, date, text, text, uuid, boolean) to authenticated;

-- recent reviews for the VA page (names of matched customers included)
create or replace function public.review_recent(p_org uuid, p_limit int default 60)
returns jsonb language sql stable security definer set search_path to 'public', 'app' as $$
  select case when app.can_run_draw(p_org) or can_see_org(p_org) then (
    select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'created_at', v.created_at, 'review_date', v.review_date,
      'store', s.name, 'rating', v.rating, 'reviewer', v.reviewer_name, 'customer', c.full_name, 'customer_id', v.customer_id,
      'link', v.link, 'notes', v.notes, 'thanks', v.thanks_status,
      'sms', (select x.status from sms_sends x where x.customer_id = v.customer_id and x.template_key = 'review_thanks'
               and x.created_at >= v.created_at - interval '1 minute' order by x.created_at limit 1))
      order by v.created_at desc), '[]')
      from (select * from reviews_log where org_id = p_org order by created_at desc limit p_limit) v
      join stores s on s.id = v.store_id left join customers c on c.id = v.customer_id)
  else '[]'::jsonb end $$;
grant execute on function public.review_recent(uuid, int) to authenticated;

insert into sms_templates(org_id, key, category, name, body, active)
select o.id, 'review_thanks', 'review', 'Thank you for your review (3+ stars)',
  'Hi {first_name}, thank you so much for your Google review of our {review_store} store. It means a lot to the team and we really appreciate you taking the time. See you next time!', true
  from orgs o where exists (select 1 from sms_templates t where t.org_id = o.id and t.key = 'review_request')
on conflict do nothing;
