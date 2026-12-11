-- 0090 Hangr Marketing worker helpers: every audited site, and which audits are already loaded (worker key only)
create or replace function public.mkt_seo_sites(p_key text) returns table (id uuid, url text, label text, org_id uuid)
language plpgsql security definer set search_path = public, app as $$
begin
  if not app.worker_ok(p_key) then raise exception 'worker key not valid'; end if;
  return query select t.id, t.url, t.label, t.org_id from mkt_sites t where t.active order by t.url;
end $$;

create or replace function public.mkt_seo_loaded(p_key text) returns table (site_id uuid, generated_at text, score numeric, source text)
language plpgsql security definer set search_path = public, app as $$
begin
  if not app.worker_ok(p_key) then raise exception 'worker key not valid'; end if;
  return query select a.site_id, to_char(a.run_at at time zone 'Australia/Melbourne', 'YYYY-MM-DD"T"HH24:MI:SS'), a.score, a.source
    from mkt_seo_audits a order by a.run_at;
end $$;

revoke execute on function public.mkt_seo_sites(text), public.mkt_seo_loaded(text) from public;
grant execute on function public.mkt_seo_sites(text), public.mkt_seo_loaded(text) to anon, authenticated;
