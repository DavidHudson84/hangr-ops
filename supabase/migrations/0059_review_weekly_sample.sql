-- 30 Nov 2026: Google review ask changed from "everyone who collected in the last 3 days" (~300 a day)
-- to a weekly random sample: on sms_settings.review_weekday (2 = Tuesday), review_per_store_week (10)
-- customers per store with 2+ visit days in the last 60 days, never asked in the last 365 days.
alter table sms_settings add column if not exists review_per_store_week int not null default 10,
  add column if not exists review_weekday int not null default 2;
-- run_flows patched in place (review block replaced); campaigns.notes for the review flow updated.
