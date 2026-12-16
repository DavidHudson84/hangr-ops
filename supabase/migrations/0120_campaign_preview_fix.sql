-- 0120: one-off campaign Preview told the truth only for marketing campaigns.
-- Announcements aren't capped and have no hold-back, so the count and cost now match what campaign_create queues;
-- the sample now carries the intro line (sms_settings.header) the way every real text does.
create or replace function public.campaign_preview(p_org uuid, p_filters jsonb, p_body text)
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare s sms_settings; n int; seg int; sample text; ann boolean := coalesce((p_filters->>'announcement')::boolean, false);
begin
  if not is_org_reader(p_org) then raise exception 'admins only'; end if;
  select * into s from sms_settings where org_id = p_org;
  select count(*) into n from app.audience(p_org, p_filters) a
   where ann or app.marketing_count(a.customer_id, now()) < s.marketing_cap_per_month;
  n := least(n, coalesce((p_filters->>'limit')::int, n));
  sample := app.with_footer(app.with_intro(replace(replace(trim(p_body), '{first_name}', 'Sarah'), '{store}', 'Albert Park'), s.header), s.footer);
  seg := app.segments(sample);
  return jsonb_build_object('recipients', n, 'segments', seg, 'announcement', ann,
     'held_back', case when ann then 0 else round(n * s.control_pct / 100.0) end,
     'est_cost', round(n * seg * s.cost_per_sms * case when ann then 100 else 100 - s.control_pct end / 100.0, 2),
     'sample', sample);
end $$;
