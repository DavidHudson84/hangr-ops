-- 30 Nov 2026: new customers who don't come back fall into My Clean POS's $10-off lapsed cycle (90/120/150 days),
-- so the Hangr day-56 "come back 10%" step is dropped. run_flows patched in place: the ('05_comeback_10pc',56,true)
-- step removed and the onboarding window shortened from 63 to 36 days.
-- Route has no Google listing of its own; it uses Albert Park's review link.
update stores r set google_review_url = a.google_review_url from stores a
 where r.org_id = 'ac49e05b-ba30-4e0e-922d-b3556025cb48' and a.org_id = r.org_id and r.name = 'Route' and a.name = 'Albert Park';
