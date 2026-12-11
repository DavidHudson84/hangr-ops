# CLAUDE.md: Hangr Ops

Owner David Hudson, not a coder. Australian spelling. Plan: AIOS `plans/2026-11-25-mdc-profit-rebuild.md` (module A).

- `index.html` + `app.js`, no build step. supabase-js and SheetJS from CDNs.
- Tenancy: `orgs` > `stores` (+ `store_aliases` mapping POS store names; null store_id = ignore) > `memberships`
  (org_admin, store_manager with store_id, va). `platform_admins` = David across every org. Access helpers:
  `is_platform_admin()`, `is_org_admin(org)`, `can_see_store(org, store)`, `can_upload(org)`.
- Logins: add a row to `invites`; the person signs up; the `hangr_apply_invite` trigger on auth.users grants it
  once the email is confirmed. No SMTP yet, so confirm by hand:
  `update auth.users set email_confirmed_at = now() where email = '…' and email_confirmed_at is null;`
- Data: `sales` (store x service x day/week/month; weeks labelled by the Sunday), `customers`
  (`cust_key` = `store name::POS name`, lower case, underscores; same rule as the old local Hangr),
  `customer_orders`, `services` (channel retail/commercial/restoration/other; drives every split), `commentary`, `uploads`.
- Views `v_sales_week` (week rows, else days rolled up), `v_sales_month`, `v_customers` (tier, quadrant, days_since
  relative to the latest order loaded). Dashboard RPCs `dash_*` are security invoker, so RLS applies.
- Commercial flag on customers: POS "Account Charge Type" ARPer Batch / ARPer Order = commercial
  (`commercial_source='pos_account'`); `manual` overrides are never overwritten.
- Scripted loads: AIOS `scripts/hangr_ops/` with `HANGR_OPS_LOADER_KEY` from AIOS `.env`.
- Schema changes were applied through the Supabase MCP (migrations 0001-0006); dump the live schema before any rebuild.
- Read policies on sales, customers, customer_orders and commentary use `store_id in (select visible_store_ids())`
  (evaluated once per query). Per-row helper calls timed out on 132k orders; don't go back to them.
  `orgs.orders_as_of` holds the latest order date (set by `refresh_customer_stats`) so `v_customers` needn't scan orders.

## Marketing (module A2, built 26 Nov 2026)
- Every SMS is a row in `sms_sends`, created only by `app.queue_sms` (renders the template, adds the
  "- MasterDC Reply STOP to opt out." footer, checks mobile, opt-outs, do-not-contact and account customers,
  holds back `control_pct`% as `held`). Statuses: pending (awaiting campaign approval) > queued > sending > sent/failed/suppressed.
- Edge Function `sms-send` (pg_cron `hangr-sms-send`, every 5 min, secret header from `internal_secrets`) sends due
  `queued` rows through Twilio only when `sms_settings.mode` is `test` (test_mobile only) or `live`, inside
  quiet hours, never Sunday. Needs Edge Function secrets TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN.
  `sms-inbound` is the Twilio reply webhook (STOP/START, signature checked).
- pg_cron `hangr-daily` runs `app.daily_job()` once per Melbourne day after 08:30: `run_flows` (onboarding,
  lapsing, winback, uncollected, review; each switched on by its `campaigns` kind='flow' row being 'approved') and
  `loyalty_prepare` (last month's $200 draw + free-order picks per loyalty_enabled store). Both refuse to act when
  `orgs.orders_as_of` is more than 10 days old.
- Offer calendar `offer_cycles` (six a year, variants vip/casual/lapsed, `max_days` audience window): `offer_preview`,
  `offer_approve` (queues four quadrant waves). One-off: `campaign_preview` / `campaign_create` (pending) /
  `campaign_approve` / `campaign_cancel`. Results: `v_sms_outcomes`, `sms_results` (orders within 30 days, sent vs held back).
- Marketing cap: `marketing_cap_per_month` (2) marketing texts in any 30 days; flows pause 14 days either side of an offer text.

## Labour (module B2, built 26 Nov 2026; admin only, `labour.js`)
- Data from AIOS `scripts/hangr_ops/labour_pull.py` (Employment Hero, read-only) and `finance_pull.py` (Xero 41450 Dr Drapes
  Revenue + restoration income accounts, read-only; DrapesQuotePro `hangr_drd_weekly` RPC) into `fin_weekly`, daily 6:15am.
- `v_labour_week` (Mon-Sun, labelled by the Sunday like sales). `services.section` maps POS services to plant streams
  (shirts, dry_cleaning, wash_fold, restoration, none); DRAFT until David confirms. Labour sections dc_production + pressing = dry_cleaning stream.
- Tabs: Plant (stream hours, labour, sales, pieces/hr, labour/piece, wage %), Stores (counter labour vs retail sales, rostered),
  Dr Drapes (weekly on Drapr finished value from 19 Jul 2026, 4- and 12-week rolling on Xero billed), Sections.
- Sections: person's home section (`labour_staff`, home_source 'manual' sticks), single-shift moves in `labour_shift_overrides`
  (kept across the daily window replace because they key on the EH timesheet id), location mapping + `signed_off`.
  Nothing writes back to Employment Hero.
- Store screen's Counter wage % tile reads `v_labour_week` (admins only; RLS hides labour from store managers).

## Org chart and role cards (module B4, 26 Nov 2026; admin only, `roles.js`)
- Labour > Org chart (`#/labour/org`) and one role card per position (`#/labour/role/<id>`).
- `positions`: code, title, area, labour section, store, reports_to, fte (what the job needs), award, purpose, responsibilities[], standards[], kpis[{label,target,metric}], source, status draft/approved, sort.
- `position_holders`: position, EH employee id, share (split someone across two positions). No pay detail stored.
- `v_staff_cost` (security invoker over admin-only `labour_rates`): cost and paid hours a week per person over the last ~9 weeks of pay runs.
- KPI `metric` keys show live figures: `plant`, `stream:<shirts|dry_cleaning|wash_fold|restoration>`, `store:<code>`, `drd`, `yoy:<retail|commercial|restoration|dr_drapes>`, `yoy:retail:<ALP|SED|WER|BUT|KIN>`.
- Seeded 26 Nov 2026 as DRAFT from the OneDrive PDs; FTE seeded from paid hours. Flags: vacant, paid hours >15% over FTE, anyone paid over 45 h/wk, staff paid but in no position.
- Staff and store managers can't see cards yet (RLS is admin only).
- Holders can be off-payroll (`position_holders.eh_employee_id` null, `ext_name`, `ext_cost_pw`). Holder rows are keyed by `id`.
- Plan changes: `positions.plan_fte`, `plan_rate`, `plan_note`; the org chart costs them and shows wage % against 12-week Xero sales (`sales_yoy`). Apply copies plan_fte into fte.

## Account health (module A3, 26 Nov 2026; admin only, `accounts.js`)
- `fin_account_weekly` (week_end, Xero contact_id, stream commercial/restoration/dr_drapes, amount ex GST, invoices) loaded by AIOS `scripts/hangr_ops/finance_pull.py` through `ingest_accounts` (loader key); `accounts` holds name, segment, owner, watch, note (screen edits stick; the loader only fills blanks).
- `account_health(p_org, p_key)`: recent 4 weeks vs the prior 12 (8 vs 24 when billed in fewer than 10 of the last 26 weeks) and vs last year. Statuses: stopped, down (<75%), new (first invoice in 16 weeks), up (>125%), steady, dormant; down/up need a usual of $500+ per window.

- Account CRM (11 Dec 2026, migrations 0097/0099/0100, `crm.js`): `account_links` maps SameDay customers / count accounts to Xero contacts (refresh scores only never-scored rows; unlink sets score 0). `crm_*` tables, RLS read by `app.reader_org_ids()`, write by `app.acct_org_ids()` (admins + role `accounts`). `crm_driver_seen.run_stop_id` / `crm_problems.run_stop_id` hold either a `sameday.run_stops` id (Issue stop) or a `sameday.stop_problems` id (driver report); `app.crm_driver_items` unions both. `sameday.stop_problems` has no FK on purpose (the SameDay move truncates run_stops). `crm_monday(p_org, p_key)` feeds the Monday labour email.
- People switch (11 Dec 2026, migration 0101): `app.person_off/person_on` save and restore memberships, invites, lab_members, sameday.admins/invites, consultant.memberships and driver/crew PINs per person (`people.switched_off_saved`); user ids from `person_logins` plus auth user by `people.email`; scoped to the org via `sameday_orgs` / `consultant_orgs`. `people-leavers-daily` cron uses `labour_staff.end_date`. `v_people` uses p.*, so rebuild it (drop + create) whenever `people` gains a column.

## Referrals and reviews (module A3, 26 Nov 2026; `growth.js`, Marketing tabs)
- Referrals: code = `referral_code(customer id)` (indexed); `referral_lookup` (RLS-respecting) finds the referrer; staff log on the tab or the customer profile; `referral_report` matches the friend's later orders by mobile (`au_mobile`). Credit each way is `sms_settings.referral_credit` (75, matching the referral_invite template); credit is applied by hand in My Clean POS, then marked Credited. One-off campaigns now fill `{code}` and `{review_url}` per customer.
- Reviews: `review_report` = review_request texts sent vs reviews logged per store (90 days); Google links editable per store (no link = no asks). Reviews are logged by hand.
- Status `lost` added to account_health: $2,000+ in 52 weeks, nothing in the recent or prior window.
- Laptop Hangr retirement: AIOS `scripts/hangr_ops/parity_check.py` (daily in labour_pull.cmd, `parity_weeks` RPC) writes `outputs/hangr-ops/parity.md`; steps in `outputs/hangr-ops/local-retirement.md`. At 26 Nov 2026 all 72 weeks match; blocked only on uploads resuming.

## $ per order (26 Nov 2026)
- Sales Incoming "orders" are service lines (each service on a ticket counts once, ~1.45 per real ticket), so never quote
  sales / those orders as the average order. The average ticket comes from Customer Orders: `dash_ticket_weeks` (retail
  customers, not Void, sales > 0, weeks labelled by the Sunday). `dash_order_mix` gives size bands (last 12 weeks loaded vs
  the same 12 weeks a year earlier) and $ per ticket by customer tier.
- Group and store screens: "Average retail order" card ($ per ticket vs last week, 12-week average, same week last year,
  weekly chart, size bands, tiers); group store table has $/ticket with vs 12-wk and vs LY.

## Targeting by average ticket (26 Nov 2026)
- `app.audience` filters `max_avg_ticket` / `min_avg_ticket` (spend_12m / orders_12m, else lifetime). Offer cycles have
  `filters` (merged into the audience in `offer_preview` / `offer_approve`): Dec 2026 cycle has `{"min_avg_ticket": 30}`.
- David's rule: low spenders (average ticket under $30) get "20% off 3 or more items" (campaign "Low spenders: 20% off 3+ items",
  draft, valid to 31 Jan 2027); higher spenders keep the regular offers. Garment-specific offers are too hard at the counter.
- `sms_results` also returns sent_orders, held_orders, held_sales so Results shows $/ticket sent vs held back.

## Offer rotation (26 Nov 2026)
- `offer_library` holds six offers (slot 1-6, variants vip/casual/lapsed). `offer_cycles` rows are now just periods.
- Customers sit in six fixed groups (`app.offer_group` = hash of customer id mod 6). In period i (order by starts_on,
  `app.cycle_no_in_seq`) group g gets offer ((i + g) mod 6) + 1 (`app.offer_slot`), so six offers run at once and each
  customer moves through all six. Template key `offer_s{slot}_{variant}`. `offer_cycles.variants` is no longer used.
- David's offer rules: % off and item counts only, no $ amounts; name items only for big-ticket work (doonas, blankets,
  curtains, trouser hems; wedding/evening gowns added as offer 6); doonas and blankets 40% off for every tier.
- Low spenders (sms_settings.low_spender_cutoff, default $30) get sms_settings.low_spender_body in every period instead of
  the rotation (template key offer_low). The Dec 2026 one-off low-spender campaign was cancelled (26 Nov 2026).
- 26 Nov 2026: David is not yet sure about the marketing; every period stays draft until he says otherwise.

## Service profiles (28 Nov 2026; migration 0007)
- Upload: My Clean POS "Sales Incoming" run by service and order. Two tabs: tab 1 store > service > one row per order (order number is a
  HYPERLINK to `.../order/receipt/<uuid>`), tab "Flat" one row per order/sub-order with Account (POS name), Phone, Email, Order Date.
  Detected by the Flat tab (before the Customer Orders check, because tab 1 also has a Start Date column). Joined on the receipt uuid.
  `ingest_order_lines` -> `order_lines` (receipt x service; re-loading replaces each receipt, so any date range and overlaps are safe).
  Customer match: cust_key (store name::POS name, same as Customer Orders), else same mobile at that store, else a new customer.
  AIOS `scripts/hangr_ops/service_orders.py` does the same from the command line (loader key).
- `services.offer_group` (DRAFT mapping, editable in Admin > Services): shirts, dry_cleaning, household, wash_fold, repairs, curtains,
  formal, shoes_leather; null = not a marketing service (commercial, restoration, re-dos). `app.refresh_service_stats` rebuilds
  `customer_services` (customer x group: orders, spend, first/last used) at every services upload. `orgs.services_from/to` = periods covered.
- Targeting: `app.audience` filters `uses`, `never_uses`, `only_uses` (arrays of groups) over `service_days` (default 365); any of
  them limits the audience to customers with service history in that window. `service_tag` = the group a campaign promotes; skips
  anyone with an `sms_sends.service_group` = tag within `sms_settings.service_repeat_days` (350, so last year's same offer can go again).
- `offer_library.service_group` tags the six offers (2 household, 3 repairs, 4 curtains, 6 formal); `offer_approve` skips customers
  offered that group within the repeat window (`skipped_repeat`) and stamps `sms_sends.service_group`. `campaign_create` stamps it too.
- Screens: customer page "Services used"; Marketing > One-off campaigns has the service filters, the "promotes" tag and a Service mix
  table (`service_mix` RPC, retail stores only); Admin > Services has the marketing group column; Sending has the repeat days.


**Two weekly reports, not three (28 Nov 2026, migration 0008).** A Sales Incoming by service and order upload covering Monday to Sunday or a whole calendar month also fills `sales` (per-service totals, via `ingest_service_totals`), so plain Sales Incoming is retired. It never overwrites a period plain Sales Incoming already loaded; there it compares and the Upload screen shows any difference. The report has no discounts column, so `sales.discounts` is 0 for weeks it loads (not shown on any screen). It includes Master Textile Restoration, which plain Sales Incoming left out. A Sun-Sat or other odd period loads profiles only.

## Upload checks and locked periods (28 Nov 2026, migration 0009)

Nothing loads unless the file is clean. `uploadGate()` in app.js runs before any write and sorts problems into
**hard** (wrong for everyone: wrong report or grouping, not Monday-Sunday / whole month, period not finished,
Include discounts not ticked, tabs from different runs, orders missing from Flat, order lines not adding up to
their service line / services to their store line / stores to the Total line, no Total line, unknown store,
or a **locked** period whose figures differ) and **soft** (looks wrong: a store that traded in the prior 9 weeks
is missing, a store more than 50% off its 4-week average (40% off 3 months for a month file), every store $0
discounts, Customer Orders more than 15% off that period's sales or uploaded before the sales file, plain Sales
Incoming at all). Soft stops tell the VA to send David a screenshot; the platform owner gets "load anyway".
Unknown Service lines are only a note. Facts come from the `upload_check` RPC (existing figures, lock, 4-period
history, expected stores, period sales).

**Locks.** `data_locks` (kind sales by grain+period_end, or orders by date range). `upload_finish` locks what each
upload loaded; everything loaded before 28 Nov was locked per week, month and order month. Rule: data already in a
locked period can't change; an empty slot in a locked range can still be filled (so backfill works). Enforced in the
database too: `upload_begin` refuses orders over a locked range that holds orders, `ingest_sales` refuses locked
periods, `ingest_service_totals` only compares. `unlock_period(lock, reason)` is platform-owner only (Admin >
Locked figures); the next clean upload re-locks. Order lines (service profiles) are not locked: they replace by
receipt. Routing: Customer Orders also has a Flat tab and a Service column; it is recognised by First/Last Order.

## Monday store reports (28 Nov 2026, migrations 0010-0012)

One email per store (Albert Park, Seddon, Werribee, Butler, Route, South Kingsville) for the week just finished,
modelled on Huward's "Summary Report for Weekly Average Sales" PDF: sales vs last week / same week last year /
12-week average (incl. this week) and its run of weeks rising or falling, discounts vs 12-week average, key points,
all stores side by side, the 12 weeks with bars against last year, services this week vs each service's 12-week
average, customers (Customer Orders: served, new, back after 6+ months), on-account vs walk-in from order_lines
(e.g. DRYZ at Butler), and counter wages % for shopfronts (v_labour_daily section store_service; per-schedule toggle).
Figures match Huward's PDF to the cent; Butler includes DRYZ (shown as account work) where his excludes it.

Pieces: `store_week_report(store, week)` (service_role or org admin only), `report_schedules` (recipients, send day,
send-after time, on/off, include wages; Admin > Monday store reports, with Preview and "Send me a test"),
`report_runs` (log), `reports_due()` (enabled, on/after send day+time and up to 2 days late, the week's sales locked
and a Customer Orders upload covering the week, not yet sent), `reports_waiting()` (Tuesday 12pm, one note to David).
Edge Function `store-reports` (verify_jwt off; modes cron/render need `app.report_settings.cron_secret`,
preview/test need an admin login). pg_cron `hangr-store-reports` every 15 min. Sent through Resend from
reports@hangr.au (domain verified), reply-to David; the key lives in `app.report_settings.resend_key`, never the repo.
All six schedules start OFF with only David as recipient.
**Exclusions (migrations 0013-0015):** `report_exclusions` takes an account out of a store's report in every week so
comparisons are like for like; DRYZ at Butler (ended Nov 2026) is the first. `app.excluded_sales(store, week)` uses
order_lines (Sales Incoming basis) where the week is loaded, else Customer Orders. The store shows as "The Butler excl.
DRYZ". Services this week still include DRYZ's lines until it stops trading. Resend key ("hangr-ops store reports",
send-only, hangr.au only) created 28 Nov 2026 and stored in `app.report_settings`; six test emails sent to David that day.

**Address:** https://ops.hangr.au since 28 Nov 2026 (CNAME file + GoDaddy CNAME `ops`). Logins are per address, so everyone signs in again once. Scripts are plain globals across app.js, marketing.js, labour.js, roles.js, accounts.js and growth.js, so a top-level const can clash between files (DOW did, 28 Nov): before pushing, concatenate all six and run `node --check`.

## Logins, password reset and two-factor (28 Nov 2026, migrations 0016-0017)

Invites only: Admin > People (Edge Function `admin-users`, verify_jwt off, checks the caller is an org admin with
two-factor) invites by email (Supabase `inviteUserByEmail`, link to https://ops.hangr.au/?set=1), resends, sends
password resets, changes role/store, removes access; the owner can reset someone's two-factor. Sign-in screen has
"Forgot password?"; `?set=1` links land on Set your password. Open sign-up is removed from the screen (David turns it
off in Supabase too). Two-factor (TOTP authenticator app) is required: `app.mfa_ok()` (session aal2) is inside
is_platform_admin, is_org_admin, can_see_org, can_see_store, can_upload and visible_store_ids, so a password alone
reads nothing (checked: 0 customers at aal1, 28,002 at aal2). Emergency switch, database only:
`update app.security_settings set require_mfa = false`. Loader-key scripts and pg_cron jobs are unaffected.
Auth emails go through Resend SMTP (key "hangr-ops sign-in emails", send-only, hangr.au) set in the Supabase
dashboard; steps in AIOS `outputs/hangr-ops/supabase-sign-in-setup.md`.

## Discounts and marketing attribution (28 Nov 2026, migrations 0018-0019)

Third weekly upload: My Clean POS **Coupons and Discounts** (Paid + Active ticked, grouped Store > Discount > Order;
title "COUPONS AND DISCOUNTS"). `loadDiscounts()` keeps only orders with a discount (FreeFlow lists every paid order,
mostly $0) into `discount_lines` (receipt, discount name, $ off, order value, pieces, start date, status, employee;
period = the paid week/month). The POS's own subtotals for percentage discounts are wrong (multiplied by the number of
orders), so totals come from the lines; completeness checks are pieces per discount, line count for named discounts,
receipt links and the Total row. Locked like sales (`data_locks` kind 'discounts'). `discount_types` (Admin >
Discounts, readable by uploaders) says what each POS discount is for; seeded DRAFT: "$10 off for SMS" marketing,
"VIP SHIRTS 30% Discount" loyalty, "FreeFlow Discount" counter. `v_sms_outcomes`: every text (sent or held back) gets
a window (`sms_settings.attribution_days`: offers 14, win-back/lapsing 21, welcome 28, uncollected 7) cut short at the
customer's next text so no sale counts twice; orders/sales from Customer Orders; redemptions = a marketing discount on
one of the customer's receipts (via order_lines) in the window. Marketing > Queue & results: extra sales vs hold-back
(20+ held back), return per $1 of SMS, Discounts used (`discount_report`). Customer page: Marketing history.
Deploy rule learnt the hard way: run `node --check` on all six scripts concatenated, and only push if it passes
(`set -e`), never chain a push after a heredoc.

**Discount checks (28 Nov 2026, migration 0020):** `order_lines` now keeps the discount, staff member and pickup staff at drop-off (service upload + Python loader). `discount_types` carries rules (max_pct, max_amount, expected_pct, min_order before discount, min_gap_days), seeded: $10 off for SMS = $10 max, order $30+, no order in 60 days; VIP shirts = 30%; FreeFlow = 20% / $40. `v_discount_checks` flags full (100% off), over_pct, over_amount, wrong_pct, under_min, recent_customer, customer_unknown, added_later (discount at payment > discount at drop-off; only visible when collected in a later week). Marketing > Discount checks (`discount_checks`): tiles, by staff member vs store average, flagged orders. Payment type is not in any report, so cash pocketing can only be inferred.

**Reviews (migration 0021):** `discount_reviews` (receipt + discount: checking / ok / misuse, note, who, when). Each flagged order links to the POS receipt (https://master.pos.mydrycleaning.com.au/api/v1.0/order/receipt/<id>) to read its order trail; confirmed misuse and still-to-check are counted per staff member.

**Marketing results report (migrations 0022-0023):** `marketing_report(org, week)` (volatile: temp table): totals for 4 and 13 weeks, by message, by store, by time since last order at send, week by week, offer/loyalty discounts used (4 weeks loaded) and discount-check counts. Rendered by `buildMarketing` in the store-reports function (kind marketing); scheduled as a `report_schedules` row with kind marketing and no store (Admin > Monday reports, off by default, Monday 4pm); Marketing > Report shows it for any week with "Email it to me". Extra sales need 20+ held back.

**Six offer waves (28 Nov 2026, migration 0024):** `app.wave_for(cycle, customer)` replaces the surname quadrants in offer_approve/offer_preview: wave = the offer the customer's group gets that cycle (`app.wave_no` = offer slot - 1), spaced evenly (up to 9 days) through the cycle from the 10am slot. Jan 2027 trial: ~2,350-2,450 customers per wave, 8 days apart.

**Yearly campaigns and service reminders (28 Nov 2026, migrations 0025-0027):** `marketing_programs` (kind yearly | reminder; enabled = David approved the wording via `program_switch`). Yearly: start day/month, run days, draft prepared `prepare_days` ahead by `run_programs` in the daily job, as a normal draft campaign (`app.build_campaign`, `campaigns.starts_on`/`program_id`) approved under One-off campaigns and sent on its start date; `program_prepare_now` makes it on demand. Reminders: `app.reminder_due` = customer_services last_used of `service_grp` ~`after_days` ago, allowed `months`, not within `repeat_days`; queued daily as category reminder (21-day results window) under a "Reminder: <name>" campaign row. Both respect hold-back, monthly cap and the 14-day gap around offer waves. Seeded OFF: curtains Feb + Sep and spring racing (yearly); doona, curtains, formal, shoes/leather (reminders). Offer waves: `sms_settings.offer_wave_days` (1 = one wave a day on six sending days; 0 = all at once). `app.render` falls back to "there" when the first name has no two letters.

**Offer wording, announcements, test texts (28 Nov 2026, migrations 0028-0029):** every money-off text ends "Show this text in store by {ends}" (offers/low spender: cycle end; welcome 10% and win-back 25%: 30 days, passed by run_flows; free order: this month). One-off campaigns can be a Customer announcement (`filters.announcement`, campaigns.kind announcement): everyone selected, no hold-back, not marketing (no cap, no DNC) but opt-outs still never texted; left out of the marketing report. Marketing > Test texts: `send_test_sms` renders any wording with sample values + footer and queues it now to any mobile; sms-send lets category test through in test mode (max 20 an hour). `message_catalogue` lists every offer, template and programme for the picker. Footer is " - MasterDC Reply STOP to opt out." (34 chars).

**Intro line (28 Nov 2026, migrations 0030-0032):** `sms_settings.header` ("David from Master Dry Cleaners here.") goes straight after the greeting via `app.with_intro` (capitalises the next word; front of the text if there is no Hi/Hey). Footer is now "Reply STOP to opt out." Bodies say "at our {store} store" instead of "Master DC {store}". Most texts are now 2 segments (~15c); both editable in Marketing > Sending.

**A/B tests and the 3rd-visit rule (28 Nov 2026, migrations 0033-0036):** `app.segments` and the screen counter know emojis/curly quotes switch a text to 70 per part. Offers can carry `variants_b` + `ab_label`; `offer_approve` splits each wave 50/50 by `app.ab_arm(cycle, customer)`, template keys end _a/_b and `sms_sends.ab` records it; `v_sms_outcomes` gains `ab` and `opted_out` (suppressed within 14 days); `offer_ab_results` + the A/B card on Offers call a winner at 95% once each side has 100+ texts. `app.audience` holds back customers with fewer than `sms_settings.marketing_min_visits` (3) distinct drop-off days whose first order is within `marketing_new_days` (120; 0 = everyone); announcements ignore it. Welcome series and Dr Drapes intro stay long on purpose (David, 28 Nov).

**Labour tidy-up (28 Nov 2026, migrations 0037-0039):** the Labour screen timed out (v_labour_week 69.5 s against the 8 s limit) because labour/finance/org-chart RLS called is_org_admin per row; policies now use `org_id = any ((select app.admin_org_ids())::uuid[])`, evaluated once per query (week view 0.7 s, shift view 0.16 s; password-only still sees nothing; shifts/rates stay read-only). New `labour_staff.override_location_id` / `override_all` / `role_note`: where a person actually works regardless of clock-on (plant clock-ons only unless override_all); `v_labour_shift` applies it (column `staff_override`). Set from David's per-person answers: Al Amin + Vanka shirts, Tenzin dry cleaning production, Jack/Seth/Aavash/Sam juniors, Peri + Jess Fielder office (Werribee shifts as clocked), Peter all Dr Drapes; everyone else confirmed and home_source locked to manual. Org chart: holders moved to match, Padam is Laundry Production Team Leader, juniors report to him; pressing, shirts and dry cleaning report to Annalise with no leads. The override isn't editable on screen yet (SQL only).

## Roster builder (4 Dec 2026; admin only, `roster.js`, Labour > Planning > Roster builder)
- `#/labour/build/<monday>/<store code|plant>`: people x days grid (type "8:30-5"), location per person, 30 min unpaid
  break on shifts over 5 h, hours/cost (latest `labour_rates` cost per hour)/wage % against `roster_plan` (store: affordable
  hours and forecast sales; plant: hours needed + overhead). Shifts already in EH show grey and count in totals.
  Fill from last week's roster or last week's hours worked.
- `roster_drafts` (one row per person per day; statuses draft/sent/edited/error/published). Trigger `app.roster_drafts_guard`:
  screens can't set eh_shift_id/sent_at; editing a sent shift marks it `edited`. Delete only while never sent.
- Edge Function `eh-roster` (admin + two-factor) POSTs `/business/{id}/rostershift?publish=false`, or PUTs an edited one
  only while EH says it's unpublished; refuses overlaps with other EH shifts; upserts `labour_roster` so screens update
  at once. **Never publishes. The EH payroll API has no delete for roster shifts**, so a sent shift is deleted in EH.
- `eh_link` (org -> EH business id 364805, `write_enabled` switch, off by default, toggled on the screen).
  EH key in Supabase Vault `eh_payroll_key`, set from AIOS with `scripts/hangr_ops/eh_key_set.py` (loader key);
  read only by service role via `eh_link_service()`. The key is an unrestricted payroll user's key.
- Deputy (Gordon Hotel) isn't connected here; Gordon still uses AIOS `push_deputy.py`.

## Training (11 Dec 2026, migration 0075; every login, `training.js`)
Sidebar **Training** for every role: a library of how-to guides per business (`#/training`), each guide at `#/training/<slug>[/<section>]`. Guides are rows in `training_guides` (org, slug, area, audience chips, status draft/live; `body` = `{intro, app_url, sections:[{id,title,who,blocks}]}`, block types p, h, steps, list, note (tip/warn/stop), terms, table, img, imgs, split, stepcards; `**bold**` and `[text](#section)` in text). Members read live guides (`app.member_org_ids()`), admins also see drafts. Screenshots sit in the private `training` bucket at `<org_id>/<slug>/<file>` and open with 1-hour signed URLs. Staff tick "I've read this" (`training_reads`); admins see who has read each guide and when. Guide page has an All/Office/Drivers filter, contents rail, click-to-enlarge, Print. Guides are published from the AIOS workspace by `scripts/hangr_ops/training_publish.py <guide.json>` (loader key: images through Edge Function `training-upload`, text through `training_guide_put`). Blur customer details in screenshots before publishing. First guide: The Route web app (Ryan Quinlan), source in AIOS `outputs/webapp-guide/`. Since 11 Dec 2026 (migration 0105) `training_guide_put` also copies each guide into TrainingDay (`training.courses`, kind guide, `body.ops_guide_id`, same status and pictures). **How-to guides for every login** (11 Dec 2026, drafts until David reads them): sources in AIOS `outputs/hangr-guides/<slug>/`, plan `plans/2026-12-11-hangr-how-to-training.md`; screenshots from the demo (made-up data). When a screen a guide shows changes, update that guide and re-publish. Ops guides: `ops-sales`, `ops-labour`, `ops-marketing`, `ops-accounts`, `ops-admin`, `ops-view-only`, `ops-store-coordinator`, `ops-va-daily-jobs`, `ops-ask-hangr`; Marketing: `marketing-client`, `marketing-workroom`.

## People across Hangr (11 Dec 2026, migration 0076; single login step 1)
Admin > People has a second card, **Everyone in Hangr**: one `people` row per person per org (name, EH id, sign-in email, kind office/floor/external, active, note), `person_apps` (app ops/sameday/lab/consultant/trainingday, role, status live = has it today / planned = switched on when that app moves onto the Hangr login), and `person_logins` (every existing Ops user, Ops invite, Lab member, SameDay office user / driver / crew PIN, Consultant user, by its id in that app's database). View `v_people` rolls them up. Admins write, admins and view-only read (`reader_org_ids` / `admin_org_ids`, no per-row functions); store co-ordinators and password-only sessions see nothing. Nothing here grants access yet: Ops access is still `memberships` (the first card); SameDay and Consultant still sign in on their own projects until steps 2 and 4. Names and emails were loaded by SQL from the other projects, never committed. Plan: AIOS `plans/2026-12-11-hangr-platform.md`.

## SameDay lives here too (12 Dec 2026, migrations 0077-0081; single login step 2)
SameDay (sameday.hangr.au, repo mdc-runs) moved out of its own project into schema **`sameday`** of this database, exposed in the Data API (Integrations > Data API > Exposed schemas). Same tables, functions and PIN logins as before; office logins are now Hangr logins and need the authenticator code (`sameday.is_admin/is_staff/can_count/my_access` call `app.mfa_ok()`). Trigger `sameday_grant_on_confirm` on `auth.users` turns a `sameday.invites` row into access when that person confirms. Plant staff count with their PIN (`sameday.crew_counts_*`); the shared factory@ login is retired. The evening report (GitHub Actions in mdc-runs) calls `sameday.report_call` with `SAMEDAY_REPORT_KEY`; linen counts read `sameday.counts_export` with the same key as before. Don't name an Ops table the same as a SameDay one and assume it's shared: they're separate schemas. Detail in mdc-runs' CLAUDE.md.

## One sign-in across Hangr apps (11 Dec 2026, single login step 3, migration 0082)
`shared/hangr.js` (served at https://ops.hangr.au/shared/hangr.js, loaded by Ops, Lab and SameDay) keeps the session's tokens in a `hangr_auth` cookie on `.hangr.au`, so signing in to one Hangr app signs you in to the others on that device, and Sign out signs that device out of all of them (David's choice). supabase-js apps pass `HangrAuth.storage` to `createClient`; SameDay uses `read/write/signOut`. A session already in localStorage is adopted on first load, so nobody was signed out by the change. **Never rename the file or the cookie** (other apps load it by URL). The sidebar's "Hangr apps" list comes from `my_hangr_apps()`: only apps this login can open, hidden when there's only one. SameDay joins it when `sameday.flags.live_on_hangr` is set (at the 12 Dec switch).

## Hangr Consultant lives here too (12 Dec 2026, migrations 0083-0085; single login step 4)
Consultant (hangr.au/app, repo Hangrapp) keeps its tables in schema `consultant` (`businesses` with one JSON blob each, `memberships` one per login, `settings`). The browser never touches the tables: it calls Edge Functions `consultant-ai`, `-state`, `-manage-access`, `-send-letter`, `-request-trial` (all verify_jwt off, each checks the login itself). Keys and settings come from `consultant.config()` (service role only): the Anthropic key from Vault `anthropic_api_key`, the Resend key from `app.report_settings`, the rest from `consultant.settings`, so no function secrets are set in the dashboard. `consultant.my_access()` says which business and role, and `mfa_needed` for owners, admins and managers without a fresh authenticator code (the Main Street demo is `mfa_exempt`). Removing someone in Consultant only deletes the login if `consultant.login_used_elsewhere()` is false, so it can't lock anyone out of Ops, SameDay or Lab. Sign-ups are closed: new businesses come through the trial form and David. Consultant shows in the app switcher once `consultant.settings.live` is true. Function sources here are the deployed copies; the app is in the Hangrapp repo.

## Hangr Marketing (11 Dec 2026, migrations 0089, 0090, 0092, `mkt.js`; AIOS plan `plans/2026-12-11-hangr-marketing.md`)
Hangr runs each client's marketing (websites, SEO, posts, signage, texts and emails); the client mostly watches.
- **Which businesses:** `org_modules` (org, module ops/labour/marketing/consultant/trainingday/lab, level, active, `client_view`). A business with an active `marketing` row is a client. `client_view = false` (MDC) means only the platform owner sees its client pages, so MDC's admins and view-only logins get no extra menu.
- **Who:** the Workroom (`#/work/clients|items|drops|seo|sites`) is for `app.is_marketer()` = platform owner or a row in `marketing_staff` (with two-factor), across every client (`app.workroom_org_ids()`; policy `orgs_read_marketer` lets staff with no membership read client names). Client pages (`#/hm/approvals|report|send|enquiries`) are for org admins, view-only and the new membership role **`marketing`** ("Marketing contact": opens only these pages; sees no sales, customers or stores) via `app.mkt_client_org_ids()`; approving and sending needs admin or marketing (`app.mkt_actor_org_ids()`). `mkt_me()` tells the app which.
- **Tables:** `mkt_items` (things to approve: kind sms/email/post/blog/signage/website/other, status draft > awaiting > approved/changes > scheduled > done/cancelled; clients never see drafts; clients change status only through `mkt_decide`), `mkt_settings` (standing approval via `mkt_set_standing`), `mkt_dropbox` (client photos and news via `mkt_drop`), `mkt_enquiries` (website enquiries; submit function comes with the website template), `mkt_reports` (monthly report html, step 2), `mkt_sites`, `mkt_seo_audits` (score, categories, issues, stats, report_md, `fixes_done` ticks). Files in private bucket `marketing` at `<org_id>/<drop|items>/<uuid>/<name>`, signed links.
- **SEO audits** run in the PRIVATE repo `DavidHudson84/hangr-workers` (GitHub Action `seo.yml`, 8am and 2pm Melbourne daily): `mkt_seo_due(p_key)` lists sites due (none yet this Melbourne month on/after `audit_day`, or `requested_at` set by "Run an audit now"), `mkt_seo_ingest` loads results. Worker key: `app.worker_keys` holds the sha256; the key is `HANGR_WORKER_KEY` in AIOS `.env` and a GitHub secret. Past laptop audits loaded by AIOS `scripts/hangr_ops/seo_backfill.py`.
- **Monthly report** (migration 0093, Edge Function `mkt-report`, Workroom > Reports `#/work/reports[/<id>]`): `mkt_month_figures(org, month)` gives the month's totals only (texts by kind with orders in the 30 days after vs the held-back customers, new / back after 6+ months / active walk-in customers vs last year, reviews logged, referrals, SEO score and change by site, items done and coming up, drops, enquiries). pg_cron `hangr-marketing-reports` (22:00 UTC on the 1st-4th = 9am Melbourne 2nd-5th) drafts last month's report for every client without one (`mkt_reports_due`) and emails David's `alert_to`; clients never get anything until a marketer adds Hangr's words (`mkt_reports.summary`), checks it and presses Publish, which emails `mkt_settings.report_to` through the store-reports Resend settings. Clients only read rows with `published_at` set. Rebuild of a published report needs `force`.
- **Brand kits and designs** (step 3, migration 0095, `design/templates.js`, Edge Function `mkt-design`, Workroom > Brand kits `#/work/brands[/<id>]` and Designs `#/work/designs[/<id>]`): `mkt_brands` (several per client; logos as data URLs, colours primary/accent/ink/paper, Google fonts, tone, photo rules, phone, website, review link, stores) and `mkt_designs` (template + fields, status draft > queued > rendering > done/failed, files in `marketing/<org>/designs/<id>/`). Workroom only; clients see designs only once sent to them as an `mkt_items` row ("Send to client to approve"). `design/templates.js` (global `HangrDesign`) holds every layout: post-square, post-portrait, poster-a4, poster-a3, counter-card-a6, review-card-a6 (QR from the brand's review link), price-board-a4 (shrinks to fit), plus the printable brand kit page; print pieces carry 3 mm bleed; its own QR encoder (byte mode, level M, versions 1-10, checked against the spec's worked example). The same file is fetched from ops.hangr.au by the hangr-workers renderer (`design/render.py`, Action `design.yml` every 2 hours 8am-6pm Melbourne, Playwright: PNG, plus PDF for print), which talks to `mkt-design` with the worker key (`mkt_design_jobs`, `mkt_design_done`, `mkt_worker_check`, `mkt_design_queued`). Changing a template changes every future render, so check a sample (`python design/render.py --sample brands.json --templates design/templates.js`). Brand kits for MDC and Dr Drapes loaded by AIOS `outputs/hangr-marketing/build/brands.py --load` (`mkt_brand_load`, worker key).
- **Social calendar** (step 4, migration 0096, Edge Function `mkt-social`, Workroom > Social `#/work/social[/<org>]`): `mkt_social_posts` (one row per post: brand, Melbourne date/time, topic, caption, channels facebook/instagram/google/linkedin, picture in `media` or from a linked design, status draft > awaiting > approved/changes > exported > posted, or cancelled). Workroom only. "Write the month with Claude" calls `mkt-social` mode `plan` (Claude Opus 5.5, structured JSON, brand kit tone, the month's offer themes without discounts, the client's new photos & news, the last 3 months of posts to avoid repeats; ~US$0.09 for 12 posts) and saves drafts; "Rewrite with Claude" is mode `rewrite`. Costs in `mkt_ai_log`. `plan` also accepts the worker key instead of a login, for a future scheduled draft. "Send drafts to the client" (`mkt_social_send`) makes one `mkt_items` approval per post (straight to approved with standing approval); the client's decision flows back through trigger `app.mkt_item_to_post`. "Export for SocialPilot" downloads one CSV per network (caption, picture links signed for 30 days separated by `;`, date time in the format chosen to match SocialPilot > Your Profile > Date and Time; optional header row), leaves out unapproved posts, past dates, Instagram without a picture and Google over 1,500 characters, then "I've loaded it into SocialPilot" (`mkt_social_mark_exported`) marks posts In SocialPilot and their approval items scheduled. "Make a design for this post" starts a post design; once rendered, its PNG lands on the post automatically. Workroom buttons use the app's `btn` class.
- **Canva** (step 5, migration 0098, Edge Function `mkt-canva`, deployed with verify_jwt OFF because Canva's OAuth redirect carries no login; every POST checks the caller's token and `mkt_canva_status()`, which is null for anyone not Workroom staff). Workroom > Canva `#/work/canva[/<org>]`: one Hangr Canva account (Pro or Teams needed for autofill) connected by the platform owner. Setup once: create a Canva Connect integration, redirect URL `https://pswvmkrtnantiwjoexyq.supabase.co/functions/v1/mkt-canva`, paste client ID + secret (`mkt_canva_set_client`, stored in Vault as `canva_client`), press Connect (OAuth + PKCE, state in `mkt_canva_oauth`, tokens in Vault `canva_tokens`; refresh tokens are single use and saved on every refresh). "Refresh templates" pulls brand templates that have data fields into `mkt_canva_templates` (Hangr's library, any marketer). "Fill in Canva" makes an `mkt_canva_jobs` row (text fields, photos uploaded to `marketing/<org>/canva-in/`), the function uploads photos as Canva assets, autofills, exports PNG into `marketing/<org>/canva/<job>/` and, if a draft social post was chosen, puts the picture on it; the screen polls the job. Canva's sign-in return lands on `#/work/canva/!<message>`. **Connected 11 Dec 2026:** Canva app "Hangr Marketing" (id AAHOGFmMiAo, draft, 'Anyone on Canva' because org-only needs Enterprise; David's Canva account has MFA, which Canva requires for API access). First brand template "Hangr hero post - Master Dry Cleaners" (EAHdarELitc; fields photo, headline, body, cta; keep headlines to two lines, Canva doesn't shrink text). Second template "Hangr hero post - Dr Drapes" (EAHdau3lsZw, same fields, Dr Drapes navy/pink and logo, placeholder photo from drdrapes.com.au). The worker key (`HANGR_WORKER_KEY`, body `{key, mode}`) may run `sync`, `add` (`template_id`, `title`) and `fill` only, for hangr-workers and AIOS tests; the platform owner can also `add`. Canva's template list lags a newly published template by a while, so `sync` keeps (and refreshes) any known template Canva still answers for and only hides one Canva says is gone (403/404); use `add` to bring a brand-new one in straight away. Each client's logo is placed on its template itself (Canva's only brand kit is Wheelie Bathrooms', so don't rely on brand kits). Body text sits at 1062 so two-line headlines don't touch it.
- **Email** (step 6, 11 Dec 2026, migration 0102, `email.js`, Edge Function `email-send` with verify_jwt OFF; pg_cron `hangr-email-send` every 5 min with `x-hangr-cron`). Email sits on top of SMS with its own cap (2 offer emails a month), 10% hold-back and unsubscribe list (`email_suppression`). Every business sends from `<from_local>@hangr.au` (default news@) under its brand's name and logo (`mkt_brands.logo_png`, hosted at `email/brands/*.png`, never rename: sent emails link to them); reply-to is campaign > brand > `email_settings.reply_to` > brand email (David, 11 Dec 2026). `email_settings.mode`: off (only tests and sign-up confirmations go), test (campaigns only to `test_email`), live. Screens: Marketing > Email campaigns (block editor: heading, text, picture into public bucket `email-images`, offer box, button, line; SMS-style audience filters; preview via the function; test send; approve queues sends at 10am Melbourne on the start date) and Marketing > Email setup (sending, reply-to per brand, sign-up QR links, sign-ups with an 'In POS' tick, unsubscribes). Audience is `app.email_audience` (POS email, a confirmed sign-up wins; 715 MDC customers with an email who ordered in the last year on 11 Dec). Public pages: `ops.hangr.au/join/?b=<org slug>` (double opt-in sign-up, `&brand=`, `&s=<store>`, `&src=`) and `ops.hangr.au/u/?t=<token>` (unsubscribe; also one-click List-Unsubscribe to the function). Resend webhook (delivered, opened, clicked, bounced, complained, failed) posts to `email-send`, signed with `internal_secrets.resend_webhook`; bounces and complaints go on the unsubscribe list. Open and click tracking switched on for hangr.au in Resend 11 Dec 2026 (David); it applies to every email sent from hangr.au, store reports and sign-in emails included. Results (`email_results`) judge on orders in 14 days vs the held-back group.
- **New client onboarding** (11 Dec 2026, migration 0104, `onboard.js`): Workroom > New client (platform owner only) creates the business (`orgs` + slug, so ops.hangr.au/<slug> works), its retail stores (codes from the name, review links optional), `org_modules` ops + marketing (level customer/plus/full), a brand, `mkt_settings` contact, `email_settings` and `sms_settings` (copied from MDC, both OFF) and the website for SEO, via `mkt_client_create(p)`, then invites the owner as admin through `admin-users`. `mkt_onboarding(p_org)` gives each client a 14-step checklist that ticks itself from the data (owner signed in, brand kit, email logo PNG, POS history, review links, SEO audit, email reply-to/footer, sending live, first approval, first report); welcome call, Canva, SocialPilot and counter cards are ticked by hand (`mkt_onboarding_ticks`, `mkt_onboarding_tick`). Still by hand: email logo PNG into `email/brands/`, Canva template, SocialPilot, a Twilio number if they want their own.
- **SEO blog builder** (step 7, 11 Dec 2026, migration 0103, `blog.js`, Edge Function `mkt-blog`, check `supabase/functions/mkt-blog/check.js`). Workroom > Blog `#/work/blog[/<brand id>]`, one post at `#/work/blog/post-<id>`. Per brand (`mkt_brands`; Wheelie Bathrooms stays out): `mkt_blog_profiles` (site, services with notes for Claude and no prices, suburbs served, store suburbs, audience, strengths, never-say, CTA, `publish_mode` export | hangr_site, post URL pattern, site pages for internal links, Search Console slot `gsc_queries`, social channels), `mkt_blog_keywords` (service + "melbourne" and service x suburb, store suburbs high; skip/priority; `v_mkt_blog_keywords` shows posts per keyword), `mkt_blog_ideas` (from the client's Hangr Marketing > Blog ideas page via `mkt_blog_suggest`, from Claude, or typed in), `mkt_blog_posts`. "Read the website" (mode `refresh`) reads WordPress REST (else the sitemap): pages, services and suburbs (only when blank), and imports the site's own past posts as `source='site'` for the sameness check. "Suggest 5 topics" (mode `suggest`) and "Write this" / "Write the post" (mode `draft`, Claude Opus 5.5, up to 3 attempts with the check's failures fed back) save a draft with `seo_check` and `similarity`. The SEO check (title 60, description 155, keyword in title/first paragraph/description/slug/H2, density, H2s, length, internal links to real pages, service link, suburb, 3-6 FAQs, CTA, sentence length, reading ease, **no prices**, no AI words or em dashes) runs again live in the editor. Sameness: 5-word runs shared 12%+ or titles 60% alike against every post of every brand counts as too close. "Send to the client" (`mkt_blog_send`, refuses with red check items) makes a 'blog' `mkt_items` approval; trigger `app.mkt_item_to_blog` syncs the decision back. WordPress sites (MDC, Dr Drapes; David, 11 Dec 2026): **export only** (Copy HTML with FAQ and BlogPosting schema, download HTML/markdown, copy Yoast fields), then "It's live on the site" (`mkt_blog_mark_live`) records the URL and, if ticked, adds approved Facebook/Instagram and Google posts to the Social calendar (`app.mkt_blog_social`). Sites Hangr builds (`hangr_site`): an approved post goes live at `publish_at` and its social posts are made automatically; `mkt_blog_public(brand)` serves live posts to such a site. Costs in `mkt_ai_log` (kinds blog_*), about US$0.06 a suggestion round. The function takes a Workroom login only (no worker key).
- **Infographics** (11 Dec 2026, migration 0107, `infographic.js`, Edge Function `mkt-infographic`, layouts in `design/templates.js`). Workroom > Infographics `#/work/infographics`, one at `#/work/infographics/<id>`. Pick a brand (not Wheelie Bathrooms) and one of its blog-profile services; "Suggest ideas" (mode `ideas`, 6 topics with a layout each) or type a topic; "Write it with Claude" (mode `draft`, Claude Opus 5.5, about US$0.06-0.07) reads the service's page on the brand's website plus up to two FAQ/how-it-works pages, the brand kit and the service notes, and fills `mkt_infographics` (content, `sources` with every claim tagged website / brand / service_notes / general, caption, alt text). Six layouts: steps, tips, dos_donts, schedule, care_symbols (24 fixed ISO 3758 care symbols, meanings never written by Claude), before_after (two photos uploaded in the editor; `mkt-design` signs `photo2` as it does `photo`). 48 line icons in `HangrDesign.ICONS`. David's rules (11 Dec 2026): facts come from the site, brand kit and service notes plus well-established fabric care; "general" claims start unticked and must be ticked as checked before the infographic can go to a client; no numbers or statistics the sources don't state (the function checks, ignoring phone numbers and care temperatures); never prices (checked, two attempts with feedback); sentence-case titles. "Rewrite with Claude" (mode `rewrite`) changes it in place. Four sizes as design templates `info-square` 1080x1080, `info-portrait` 1080x1350, `info-a4` (print), `info-blog` 1200x1600; the body text shrinks to fit. "Render files" calls `mkt_infographic_render(id, sizes)`, which upserts one `mkt_designs` row per size (`infographic_id`; reused on re-render, so the Designs list hides them) for the hangr-workers `design.yml` renderer. "Use it": a draft Social post (square or portrait PNG, caption, date, channels, `design_id`), add the blog PNG with alt text to a blog post's `media`, or Send to client (a 'post' `mkt_items` approval with every PNG and PDF). The function takes a Workroom login only (no worker key); costs in `mkt_ai_log` (kinds info_*).
