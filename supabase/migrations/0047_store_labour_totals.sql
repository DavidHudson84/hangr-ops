-- Store managers see their own store's weekly labour totals (cost and hours), never per person.
-- Individual shifts, names and rates stay in the admin-only labour tables.
create or replace function public.store_labour_totals(p_store uuid, p_from date, p_to date)
returns table (week_end date, cost numeric, hours numeric)
language sql stable security definer set search_path = public, app as $$
  select w.week_end, sum(w.cost), sum(w.hours)
  from v_labour_week w join stores s on s.id = w.store_id
  where w.store_id = p_store and w.section <> 'alterations' and w.week_end between p_from and p_to
    and (can_see_store(s.org_id, s.id) or is_org_reader(s.org_id))
  group by w.week_end order by w.week_end $$;
revoke all on function public.store_labour_totals(uuid, date, date) from public;
grant execute on function public.store_labour_totals(uuid, date, date) to authenticated;
