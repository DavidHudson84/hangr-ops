-- 0066: data_health counted lock coverage wrongly. Sales and discount locks are stored by period end
-- (date_from = date_to = the Sunday, or the month end); Customer Orders locks are date ranges.
create or replace function app.week_locked(p_org uuid, p_kind text, p_we date) returns boolean
language sql stable security definer set search_path to 'public', 'app' as $$
  select case when p_kind = 'orders' then
      (select count(distinct d::date) from data_locks l, generate_series(greatest(l.date_from, p_we - 6), least(l.date_to, p_we), interval '1 day') d
        where l.org_id = p_org and l.kind = p_kind and l.unlocked_at is null and l.date_from <= p_we and l.date_to >= p_we - 6) >= 6
    else exists (select 1 from data_locks l where l.org_id = p_org and l.kind = p_kind and l.unlocked_at is null and l.grain = 'week' and l.date_to = p_we)
      or (exists (select 1 from data_locks l where l.org_id = p_org and l.kind = p_kind and l.unlocked_at is null and l.grain = 'month'
                   and l.date_to = (date_trunc('month', p_we - 6) + interval '1 month - 1 day')::date)
          and exists (select 1 from data_locks l where l.org_id = p_org and l.kind = p_kind and l.unlocked_at is null and l.grain = 'month'
                   and l.date_to = (date_trunc('month', p_we) + interval '1 month - 1 day')::date))
  end $$;

create or replace function public.data_health(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'app' as $$
declare last_sun date := (current_date - extract(isodow from (now() at time zone 'Australia/Melbourne')::date)::int);
        res jsonb;
begin
  if not (app.can_run_draw(p_org) or can_see_org(p_org)) then raise exception 'not allowed'; end if;
  with wk as (select (last_sun - 7 * g)::date we from generate_series(0, 25) g),
  feeds as (select * from (values ('sales', 'Service report (sales)'), ('orders', 'Customer Orders'), ('discounts', 'Coupons and Discounts')) f(kind, label)),
  lines as (select (o.order_date + (7 - extract(isodow from o.order_date)::int))::date we, count(*) n
              from order_lines o where o.org_id = p_org and o.order_date > last_sun - 7 * 26 group by 1),
  med as (select percentile_cont(0.5) within group (order by n) m from lines where we > last_sun - 7 * 13)
  select jsonb_build_object(
    'last_sunday', last_sun,
    'feeds', (select jsonb_agg(jsonb_build_object('kind', f.kind, 'label', f.label,
        'loaded_to', (select max(date_to) from data_locks l where l.org_id = p_org and l.kind = f.kind and l.unlocked_at is null),
        'last_upload', (select max(u.created_at) from uploads u where u.org_id = p_org and u.status = 'done'
                          and u.kind = case f.kind when 'sales' then 'services' else f.kind end),
        'missing', (select coalesce(jsonb_agg(w.we order by w.we desc), '[]') from wk w
                     where w.we >= (select min(l.date_to) from data_locks l where l.org_id = p_org and l.kind = f.kind)
                       and not app.week_locked(p_org, f.kind, w.we)))
        order by f.kind = 'sales' desc, f.kind = 'orders' desc) from feeds f),
    'thin_weeks', (select coalesce(jsonb_agg(jsonb_build_object('week_end', w.we, 'lines', coalesce(l.n, 0), 'normal', round((select m from med)::numeric))
                      order by w.we desc), '[]')
                    from wk w left join lines l on l.we = w.we
                   where w.we > last_sun - 7 * 26 and coalesce(l.n, 0) < 0.5 * (select m from med)),
    'failed_uploads', (select coalesce(jsonb_agg(jsonb_build_object('at', u.created_at, 'kind', u.kind, 'file', u.file_name, 'notes', left(u.notes, 300))
                          order by u.created_at desc), '[]')
                        from uploads u where u.org_id = p_org and u.status <> 'done' and u.created_at > now() - interval '14 days'
                         and not exists (select 1 from uploads v where v.org_id = p_org and v.kind = u.kind and v.status = 'done'
                                          and v.date_from = u.date_from and v.date_to = u.date_to and v.created_at > u.created_at)),
    'replies_open', (select count(*) from sms_replies where org_id = p_org and status = 'open'),
    'reviews_7d', (select count(*) from reviews_log where org_id = p_org and created_at > now() - interval '7 days'),
    'fixups', (select (public.customer_fixups(p_org)->>'total')::int),
    'draw_pending', (select count(*) from loyalty_picks where org_id = p_org and status = 'pending'
                       and month = (date_trunc('month', current_date) - interval '1 month')::date),
    'codes_open', (select count(*) from discount_types where org_id = p_org and purpose is null and va_note is null)
                + (select count(*) from services where org_id = p_org and not confirmed and va_note is null),
    'referrals_uncredited', (select count(*) from referrals where org_id = p_org and status = 'logged'))
  into res from (select 1) one;
  return res;
end $$;

