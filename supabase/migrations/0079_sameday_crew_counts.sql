-- Counts on the plant PIN sign-in (David, 11 Dec 2026): replaces the shared factory@ login.
-- Any active plant staff member can count; every number is stamped with their name.
-- Reopening a finished week stays with the office.
create or replace function sameday.crew_counts_sheet(p_token text)
returns jsonb language plpgsql security definer set search_path to 'sameday', 'extensions', 'pg_temp' as $$
declare v_crew uuid := sameday.crew_from_token(p_token); v_biz uuid; v_name text;
begin
  select business_id, display_name into v_biz, v_name from sameday.crew where id = v_crew;
  return jsonb_build_object('me', v_name, 'today', sameday.biz_today(v_biz), 'accounts', coalesce((
    select jsonb_agg(jsonb_build_object('id', a.id, 'slug', a.slug, 'name', a.name, 'note', a.note, 'cadence', a.cadence,
      'count_items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'slug', i.slug, 'label', i.label, 'seq', i.seq, 'is_active', i.is_active))
                         from sameday.count_items i where i.account_id = a.id), '[]')) order by a.seq)
      from sameday.count_accounts a where a.business_id = v_biz and a.is_active), '[]'));
end $$;

create or replace function sameday.crew_counts_week(p_token text, p_mon date, p_from date)
returns jsonb language plpgsql security definer set search_path to 'sameday', 'extensions', 'pg_temp' as $$
declare v_crew uuid := sameday.crew_from_token(p_token); v_biz uuid;
begin
  select business_id into v_biz from sameday.crew where id = v_crew;
  return jsonb_build_object(
    'entries', coalesce((select jsonb_agg(jsonb_build_object('item_id', e.item_id, 'count_date', e.count_date, 'qty', e.qty))
       from sameday.count_entries e where e.business_id = v_biz and e.count_date between p_mon and p_mon + 6), '[]'),
    'weeks', coalesce((select jsonb_agg(jsonb_build_object('week_start', w.week_start, 'finished_at', w.finished_at,
       'finished_name', w.finished_name, 'collected_at', w.collected_at))
       from sameday.count_weeks w where w.business_id = v_biz and w.week_start >= least(p_from, p_mon)), '[]'));
end $$;

create or replace function sameday.crew_counts_save(p_token text, p_item_id uuid, p_date date, p_qty integer)
returns jsonb language plpgsql security definer set search_path to 'sameday', 'extensions', 'pg_temp' as $$
declare v_crew uuid := sameday.crew_from_token(p_token); v_cbiz uuid; v_name text;
        v_biz uuid; v_tz text; v_today date; v_week sameday.count_weeks%rowtype;
begin
  select business_id, display_name into v_cbiz, v_name from sameday.crew where id = v_crew;
  select i.business_id into v_biz from sameday.count_items i join sameday.count_accounts a on a.id = i.account_id
   where i.id = p_item_id and i.is_active and a.is_active;
  if v_biz is null or v_biz <> v_cbiz then raise exception 'That item is not on the count sheet.'; end if;
  select timezone into v_tz from sameday.businesses where id = v_biz;
  v_today := (now() at time zone v_tz)::date;
  if p_date > v_today then raise exception 'That day has not happened yet.'; end if;
  if p_date < v_today - 120 then raise exception 'That day is too far back to change here.'; end if;
  select * into v_week from sameday.count_weeks where business_id = v_biz and week_start = sameday._count_monday(p_date);
  if v_week.collected_at is not null then raise exception 'That week has already gone to accounts. Ask them to change the invoice.'; end if;
  if v_week.finished_at is not null then raise exception 'That week is marked finished. Ask the office to reopen it.'; end if;
  if p_qty is null then
    delete from sameday.count_entries where business_id = v_biz and item_id = p_item_id and count_date = p_date;
  else
    if p_qty < 0 or p_qty > 100000 then raise exception 'That number does not look right.'; end if;
    insert into sameday.count_entries (business_id, item_id, count_date, qty, entered_by, entered_name)
    values (v_biz, p_item_id, p_date, p_qty, null, v_name)
    on conflict (business_id, item_id, count_date) do update
      set qty = excluded.qty, entered_by = null, entered_name = excluded.entered_name, updated_at = now();
  end if;
  return jsonb_build_object('ok', true, 'qty', p_qty);
end $$;

create or replace function sameday.crew_counts_finish_week(p_token text, p_week_start date)
returns jsonb language plpgsql security definer set search_path to 'sameday', 'extensions', 'pg_temp' as $$
declare v_crew uuid := sameday.crew_from_token(p_token); v_biz uuid; v_name text; v_tz text; v_today date;
        v_mon date := sameday._count_monday(p_week_start);
begin
  select c.business_id, c.display_name, b.timezone into v_biz, v_name, v_tz
    from sameday.crew c join sameday.businesses b on b.id = c.business_id where c.id = v_crew;
  v_today := (now() at time zone v_tz)::date;
  if v_today < v_mon + 4 then raise exception 'That week is not over yet.'; end if;
  insert into sameday.count_weeks (business_id, week_start, finished_at, finished_by, finished_name)
  values (v_biz, v_mon, now(), null, v_name)
  on conflict (business_id, week_start) do update
    set finished_at = coalesce(count_weeks.finished_at, now()),
        finished_name = coalesce(count_weeks.finished_name, excluded.finished_name);
  return jsonb_build_object('ok', true, 'week_start', v_mon);
end $$;

revoke execute on function sameday.crew_counts_sheet(text), sameday.crew_counts_week(text, date, date),
  sameday.crew_counts_save(text, uuid, date, integer), sameday.crew_counts_finish_week(text, date) from public, authenticated;
grant execute on function sameday.crew_counts_sheet(text), sameday.crew_counts_week(text, date, date),
  sameday.crew_counts_save(text, uuid, date, integer), sameday.crew_counts_finish_week(text, date) to anon;
