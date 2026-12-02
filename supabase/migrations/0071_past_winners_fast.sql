-- 0071 (3 Dec 2026): the earlier-winners upload timed out. Each row scanned all ~28k customers twice
-- (normalised mobile, then name). Index both lookups, and also match names given as "First Last"
-- against My Clean POS's "Last, First".
create index if not exists customers_norm_mobile on customers (org_id, app.norm_mobile(mobile));
create index if not exists customers_lower_name on customers (org_id, lower(full_name));

create or replace function public.loyalty_past_winners_load(p_org uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path to 'public', 'app' as $$
declare r jsonb; mob text; sid uuid; cid uuid; nm text; alt text; n int := 0; matched int := 0;
        unmatched jsonb := '[]'; redrawn jsonb := '[]'; p record; w record;
begin
  if not app.can_run_draw(p_org) then raise exception 'not allowed'; end if;
  delete from loyalty_past_winners where org_id = p_org;
  for r in select * from jsonb_array_elements(p_rows) loop
    mob := app.norm_mobile(r->>'mobile');
    select id into sid from stores where org_id = p_org and lower(name) = lower(trim(r->>'store'));
    cid := null;
    if mob is not null then
      select id into cid from customers where org_id = p_org and app.norm_mobile(mobile) = mob
       order by (store_id = sid) desc nulls last, last_order desc nulls last limit 1;
    end if;
    nm := lower(regexp_replace(trim(coalesce(r->>'name', '')), '\s+', ' ', 'g'));
    if cid is null and nm <> '' then
      -- "Jane Smith" -> "smith, jane"; "Jane Mary Smith" -> "smith, jane mary"
      alt := case when nm like '%,%' or nm !~ ' ' then nm
                  else regexp_replace(nm, '^(.*) (\S+)$', '\2, \1') end;
      select id into cid from customers where org_id = p_org and lower(full_name) in (nm, alt)
       order by (store_id = sid) desc nulls last, last_order desc nulls last limit 1;
    end if;
    insert into loyalty_past_winners(org_id, month, kind, store_id, name, mobile, customer_id)
    values (p_org, date_trunc('month', (r->>'month')::date)::date,
            case when r->>'prize' ilike '%free%' then 'free_order' else 'draw' end, sid, r->>'name', mob, cid);
    n := n + 1;
    if cid is null then unmatched := unmatched || jsonb_build_object('name', r->>'name', 'mobile', r->>'mobile', 'store', r->>'store');
    else matched := matched + 1; end if;
  end loop;
  for p in select lp.* from loyalty_picks lp where lp.org_id = p_org and lp.status = 'pending' and lp.customer_id is not null
            and lp.customer_id = any(app.recent_winners(p_org, lp.month)) loop
    select * into w from app.pick_winner(p.org_id, p.month, p.kind, p.store_id, p.excluded || p.customer_id);
    update loyalty_picks set customer_id = w.winner, redraws = redraws + 1, excluded = excluded || p.customer_id where id = p.id;
    redrawn := redrawn || jsonb_build_object('store', (select name from stores where id = p.store_id), 'kind', p.kind, 'month', p.month);
  end loop;
  return jsonb_build_object('loaded', n, 'matched', matched, 'unmatched', unmatched, 'redrawn', redrawn);
end $$;
revoke all on function public.loyalty_past_winners_load(uuid, jsonb) from public, anon;
grant execute on function public.loyalty_past_winners_load(uuid, jsonb) to authenticated;
