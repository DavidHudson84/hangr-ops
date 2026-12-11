-- The evening report runs from GitHub Actions. It used the old project's service key;
-- in the Hangr database it uses its own key instead (only the sha256 is stored here).
create table if not exists sameday.report_keys (key_hash text primary key, note text, created_at timestamptz not null default now());
alter table sameday.report_keys enable row level security;
revoke all on sameday.report_keys from anon, authenticated;
insert into sameday.report_keys (key_hash, note) values ('92e6e16daa6e2ff2a75f978f30aa10d14e649c2d1cb940e24bcdeccdfc953252', 'GitHub Actions secret SAMEDAY_REPORT_KEY, 12 Dec 2026') on conflict do nothing;

create or replace function sameday.report_call(p_key text, p_fn text, p_args jsonb default '{}')
returns jsonb language plpgsql security definer set search_path to 'sameday', 'extensions', 'pg_temp' as $$
declare v jsonb;
begin
  if p_key is null or not exists (select 1 from sameday.report_keys where key_hash = encode(extensions.digest(p_key, 'sha256'), 'hex')) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  if p_fn = 'daily_report' then
    v := sameday.daily_report(p_args->>'p_business_slug', (p_args->>'p_date')::date);
  elsif p_fn = 'claim_report_send' then
    v := sameday.claim_report_send(p_args->>'p_business_slug', (p_args->>'p_date')::date, coalesce(p_args->>'p_kind', 'daily'));
  elsif p_fn = 'mark_report_sent' then
    perform sameday.mark_report_sent(p_args->>'p_business_slug', (p_args->>'p_date')::date, coalesce(p_args->>'p_kind', 'daily'),
      p_args->>'p_provider_id', (select array_agg(x) from jsonb_array_elements_text(p_args->'p_recipients') x));
    v := null;
  else raise exception 'Unknown report call';
  end if;
  return v;
end $$;
revoke execute on function sameday.report_call(text, text, jsonb) from public, authenticated;
grant execute on function sameday.report_call(text, text, jsonb) to anon;
