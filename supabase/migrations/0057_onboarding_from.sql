-- 30 Nov 2026: My Clean POS already texted earlier new customers, so the new-customer flow
-- only picks up customers whose first order is on or after sms_settings.onboarding_from (MDC: 23 Nov 2026).
alter table sms_settings add column if not exists onboarding_from date;
update sms_settings set onboarding_from = '2026-11-23' where org_id = 'ac49e05b-ba30-4e0e-922d-b3556025cb48';
-- run_flows patched in place: onboarding filter gains
--   and (s.onboarding_from is null or c.first_order >= s.onboarding_from)
