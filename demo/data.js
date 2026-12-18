/* Hangr Ops demo: synthetic data for a made-up business, "Main St Dry Cleaners" in Bendigo.
   Everything is invented and deterministic: seeded random streams and fixed dates, so the demo is identical on
   every load. Nothing here is real business, customer or staff data. Mobiles are from ACMA's fictional range,
   emails are @example.com.

   The build runs in stages so the numbers agree across every screen:
     1. retail customers and their visits (a renewal process shaped by season and each store's trend)
     2. commercial accounts and their weekly drop-offs
     3. marketing texts, with a measurable lift for the people texted (and none for the 10% held back)
     4. orders and service lines from every visit, then one calibration factor per store to land the annual sales
     5. discounts, loyalty picks, labour, org chart, settings
   Views (v_sales_week, v_customers, v_labour_week...) are built from the same rows the RPCs use. */
(function (root) {
  'use strict';

  /* ---------- deterministic randomness: one named stream per area, so changing one area doesn't reshuffle another ---------- */
  function hashStr(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function makeRng(name) {
    let a = (hashStr('hangr-demo:' + name) ^ 0x9E3779B9) >>> 0;
    const next = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const r = () => next();
    r.int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
    r.pick = arr => arr[Math.floor(next() * arr.length)];
    r.chance = p => next() < p;
    r.normal = () => { let u = 0; while (!u) u = next(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next()); };
    r.logn = sd => Math.exp(sd * r.normal() - sd * sd / 2); // mean 1
    r.poisson = lam => { if (lam <= 0) return 0; if (lam > 30) return Math.max(0, Math.round(lam + Math.sqrt(lam) * r.normal())); const L = Math.exp(-lam); let k = 0, p = 1; do { k++; p *= next(); } while (p > L); return k - 1; };
    r.weighted = (items, w) => { let t = 0; for (const x of w) t += x; let u = next() * t; for (let i = 0; i < items.length; i++) { u -= w[i]; if (u <= 0) return items[i]; } return items[items.length - 1]; };
    const hex8 = () => ((next() * 4294967296) >>> 0).toString(16).padStart(8, '0');
    r.uuid = () => { const a = hex8(), b = hex8(), c = hex8(), d = hex8(); return `${a}-${b.slice(0, 4)}-4${b.slice(5)}-${'89ab'[c.charCodeAt(0) & 3]}${c.slice(1, 4)}-${c.slice(4)}${d}`; };
    return r;
  }

  /* ---------- dates as whole days since 1970 (UTC), so there is no timezone or daylight-saving drift ---------- */
  const DAY = 864e5;
  const dn = s => Math.round(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY);
  const ISO_BASE = dn('2000-01-01'), ISO = [];
  const isoOf = d => ISO[d - ISO_BASE] || (ISO[d - ISO_BASE] = new Date(d * DAY).toISOString().slice(0, 10));
  const dow = d => (d + 4) % 7; // 0 = Sunday
  const weekEnd = d => d + (7 - dow(d)) % 7; // weeks are labelled by their Sunday
  const MS = new Map();
  const monthStart = d => { let m = MS.get(d); if (m == null) { m = dn(isoOf(d).slice(0, 8) + '01'); MS.set(d, m); } return m; };
  const stamp = (d, hh, mm) => `${isoOf(d)}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+11:00`;

  const D0 = dn('2024-07-01');       // first day of loaded sales
  const ASOF = dn('2026-11-22');     // last day loaded (Sunday); the demo's "today" is Tuesday 24 Nov 2026
  const TODAY = dn('2026-11-24');
  const LB0 = dn('2025-11-17');      // labour history starts the Monday before LB_FROM in labour.js
  const ORG_ID = '5d1c3a7e-2b4f-4c1a-9e6d-0a7b3c2d1e01';
  const USER_ID = '9f8e7d6c-5b4a-4321-8fed-cba987654321';

  /* ---------- trading calendar ---------- */
  const CLOSED = new Set(['2024-01-01', '2024-03-29', '2024-12-25', '2024-12-26', '2025-01-01', '2025-04-18', '2025-12-25', '2025-12-26', '2026-01-01', '2026-04-03', '2026-12-25', '2026-12-26'].map(dn));
  const isClosed = d => dow(d) === 0 || CLOSED.has(d);
  const nextOpen = d => { while (isClosed(d)) d++; return d; };
  // weekly shape of retail work through the year (1 = an average week)
  const SEASON_PTS = [[0, 1, .60], [0, 6, .74], [0, 15, .82], [0, 31, .88], [1, 15, .92], [2, 1, .96], [3, 1, .98], [3, 20, .94], [4, 10, 1.02], [5, 1, 1.08], [6, 15, 1.08], [7, 15, 1.02],
    [8, 10, .99], [9, 10, 1.02], [9, 25, 1.10], [10, 8, 1.13], [10, 20, 1.05], [11, 1, 1.10], [11, 12, 1.24], [11, 21, 1.20], [11, 24, 1.05], [11, 27, .72], [11, 31, .62]];
  const CUM_M = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  const SEASON_DOY = SEASON_PTS.map(([m, d, v]) => [CUM_M[m] + d - 1, v]);
  const seasonRaw = d => {
    const s = isoOf(d), m = +s.slice(5, 7) - 1, day = +s.slice(8, 10), x = Math.min(364, CUM_M[m] + day - 1);
    let i = 0; while (i < SEASON_DOY.length - 1 && SEASON_DOY[i + 1][0] <= x) i++;
    const [x0, v0] = SEASON_DOY[i], [x1, v1] = SEASON_DOY[Math.min(i + 1, SEASON_DOY.length - 1)];
    return x1 === x0 ? v0 : v0 + (v1 - v0) * (x - x0) / (x1 - x0);
  };
  const SEASON = new Map();
  const season = d => { let v = SEASON.get(d); if (v == null) { v = seasonRaw(d); SEASON.set(d, v); } return v; };
  const DOW_W = [0, 1.25, 1.0, .95, 1.0, 1.1, .75]; // Sun..Sat share of retail drop-offs
  // pick a trading day in d's week by the weekday shape (keeps weekly counts, gives realistic Monday peaks)
  const DIW_CUM = [1.25, 2.25, 3.2, 4.2, 5.3, 6.05];
  const dayInWeek = (r, d) => { const mon = d - ((dow(d) + 6) % 7), u = r() * 6.05; let k = 0; while (k < 5 && u > DIW_CUM[k]) k++; return nextOpen(mon + k); };

  /* ---------- the business ---------- */
  const STORES = [
    { key: 'main', code: 'main_st', name: 'Main Street', pre: 'MST', id: '1f4e2a9c-6b3d-4e8a-a1c2-7d5e9f0b1a01', target2025: 10450, g1: .03, g2: .072, acq: 13.0, initial: 470, address: '214 Main Street, Bendigo' },
    { key: 'kf', code: 'kangaroo_flat', name: 'Kangaroo Flat', pre: 'KFL', id: '2a5f3b0d-7c4e-4f9b-b2d3-8e6f0a1c2b02', target2025: 6800, g1: .03, g2: .024, acq: 9.0, initial: 320, address: 'High Street, Kangaroo Flat' },
    { key: 'strath', code: 'strathdale', name: 'Strathdale', pre: 'STD', id: '3b6a4c1e-8d5f-4a0c-c3e4-9f7a1b2d3c03', target2025: 4700, g1: .012, g2: -.068, acq: 6.6, initial: 240, address: 'Strathdale shopping centre' },
  ];
  const STORE_BY_KEY = Object.fromEntries(STORES.map(s => [s.key, s]));
  // log-linear sales trend per store: 2024 average ~ 1/(1+g1), 2025 = 1, 2026 ~ (1+g2)
  const A24 = dn('2024-07-01'), A25 = dn('2025-07-01'), A26 = dn('2026-07-01');
  const trend = (st, d) => {
    if (d < A25) return Math.exp(-Math.log(1 + st.g1) * (A25 - d) / 365);
    return Math.exp(Math.log(1 + st.g2) * (d - A25) / 365);
  };
  void A24; void A26;

  // POS services: price is inc GST per piece; section = plant work stream; group = marketing group
  const SERVICES = [
    { name: 'Dry Cleaning', channel: 'retail', section: 'dry_cleaning', group: 'dry_cleaning', price: 16.9, w: 40 },
    { name: 'Shirts', channel: 'retail', section: 'shirts', group: 'shirts', price: 4.95, w: 18 },
    { name: 'Press Only', channel: 'retail', section: 'dry_cleaning', group: 'dry_cleaning', price: 9.5, w: 4 },
    { name: 'Formal & Evening Wear', channel: 'retail', section: 'dry_cleaning', group: 'formal', price: 34, w: 3 },
    { name: 'Household', channel: 'retail', section: 'wash_fold', group: 'household', price: 26, w: 4.5 },
    { name: 'Wash & Fold', channel: 'retail', section: 'wash_fold', group: 'wash_fold', price: 31, w: 6 },
    { name: 'Alterations & Repairs', channel: 'retail', section: 'alterations', group: 'repairs', price: 21, w: 12 },
    { name: 'Doonas', channel: 'retail', section: 'wash_fold', group: 'household', price: 42, w: 0 },
    { name: 'Wedding Gowns', channel: 'retail', section: 'dry_cleaning', group: 'formal', price: 249, w: 0 },
    { name: 'Curtains', channel: 'retail', section: 'dry_cleaning', group: 'curtains', price: 28, w: 0 },
    { name: 'Leather & Suede', channel: 'retail', section: 'dry_cleaning', group: 'shoes_leather', price: 69, w: 0 },
    { name: 'Commercial Linen', channel: 'commercial', section: 'wash_fold', group: null, price: 2.2, w: 0 },
    { name: 'Commercial Uniforms', channel: 'commercial', section: 'shirts', group: null, price: 3.4, w: 0 },
    { name: 'Commercial Dry Cleaning', channel: 'commercial', section: 'dry_cleaning', group: null, price: 12.5, w: 0 },
    { name: 'Re-do / No Charge', channel: 'other', section: 'none', group: null, price: 0, w: 0 },
  ];
  const SVC = Object.fromEntries(SERVICES.map((s, i) => [s.name, i]));
  const SMALL = SERVICES.map((s, i) => [i, s.w]).filter(x => x[1] > 0);

  /* ---------- names (invented combinations) ---------- */
  const FIRST_F = ['Olivia', 'Charlotte', 'Amelia', 'Isla', 'Ava', 'Grace', 'Chloe', 'Sophie', 'Emily', 'Ruby', 'Zoe', 'Harper', 'Matilda', 'Lily', 'Ella', 'Sienna', 'Jessica', 'Sarah', 'Rebecca', 'Michelle', 'Lisa', 'Kylie', 'Melissa', 'Nicole', 'Jodie', 'Tracey', 'Leanne', 'Kim', 'Sharon', 'Deborah', 'Helen', 'Margaret', 'Patricia', 'Jennifer', 'Susan', 'Wendy', 'Julie', 'Megan', 'Hannah', 'Priya', 'Ananya', 'Aisha', 'Fatima', 'Mei', 'Ling', 'Yuki', 'Hana', 'Minh', 'Ngoc', 'Maria', 'Sofia', 'Elena', 'Giulia', 'Aroha', 'Tahlia', 'Brooke', 'Kate', 'Anna', 'Lauren', 'Claire', 'Natalie', 'Jasmine', 'Amira', 'Leila', 'Nadia', 'Tegan', 'Bianca', 'Rachel', 'Danielle', 'Erin', 'Holly', 'Imogen', 'Georgia', 'Pippa', 'Rosie', 'Bree', 'Courtney', 'Shanelle', 'Mandy', 'Gail', 'Joy', 'Lorraine', 'Beverley', 'Noelene'];
  const FIRST_M = ['Jack', 'Oliver', 'William', 'Noah', 'Thomas', 'James', 'Lucas', 'Henry', 'Liam', 'Ethan', 'Max', 'Harrison', 'Lachlan', 'Cooper', 'Riley', 'Mitchell', 'Daniel', 'Matthew', 'Andrew', 'Michael', 'Peter', 'Paul', 'Mark', 'Steven', 'Craig', 'Brett', 'Darren', 'Shane', 'Glenn', 'Robert', 'John', 'Geoff', 'Ian', 'Ray', 'Trevor', 'Kevin', 'Arjun', 'Rohan', 'Vikram', 'Mohammed', 'Omar', 'Ali', 'Hassan', 'Wei', 'Jun', 'Kenji', 'Duc', 'Huy', 'Tuan', 'Marco', 'Luca', 'Giorgio', 'Nikos', 'Dimitri', 'Tane', 'Kwame', 'Chidi', 'Samuel', 'Isaac', 'Joel', 'Nathan', 'Ben', 'Sam', 'Josh', 'Luke', 'Tom', 'Patrick', 'Sean', 'Callum', 'Angus', 'Hamish', 'Rhys', 'Jarrod', 'Dean', 'Wayne', 'Barry', 'Graham', 'Neil', 'Colin', 'Stuart', 'Fraser', 'Archie', 'Hugo'];
  const LAST = ['Smith', 'Jones', 'Williams', 'Brown', 'Wilson', 'Taylor', 'Johnson', 'Martin', 'Anderson', 'Thompson', 'Nguyen', 'Tran', 'Le', 'Pham', 'Thomas', 'Walker', 'Harris', 'Lee', 'Ryan', 'Robinson', 'Kelly', 'King', 'Davis', 'Wright', 'Evans', 'Roberts', 'Green', 'Hall', 'Wood', 'Jackson', 'Clarke', 'Patel', 'Singh', 'Sharma', 'Kaur', 'Chen', 'Wang', 'Zhang', 'Li', 'Liu', 'Huang', 'Kim', 'Park', 'Rossi', 'Russo', 'Romano', 'Ferrari', 'Esposito', 'Bianchi', 'Papadopoulos', 'Nikolaidis', "O'Brien", "O'Connor", 'Murphy', 'McDonald', 'Campbell', 'Stewart', 'Mitchell', 'Young', 'Scott', 'Morris', 'Cook', 'Bennett', 'Hughes', 'Price', 'Turner', 'Baker', 'Hill', 'Moore', 'Cooper', 'Ward', 'Watson', 'Morgan', 'Bell', 'Murray', 'Hamilton', 'Fraser', 'Grant', 'Reid', 'Gibson', 'Ross', 'Henderson', 'Sullivan', 'Kennedy', 'Burke', 'Fitzgerald', 'Doyle', 'Byrne', 'Haddad', 'Khoury', 'Rahman', 'Hussain', 'Ahmed', 'Okafor', 'Mensah', 'Mendes', 'Silva', 'Santos', 'Costa', 'Kowalski', 'Nowak', 'Horvat', 'Jovanovic', 'Petrovic', 'Schmidt', 'Muller', 'Weber', 'Fischer', 'Becker', 'Van Der Berg', 'De Vries', 'Jansen', 'Andersen', 'Nielsen', 'Larsen', 'Tanaka', 'Sato', 'Suzuki', 'Yamamoto', 'Watanabe', 'Taufa', 'Fifita', 'Ngata', 'Parata', 'Walsh', 'Barnes', 'Hayes', 'Knight', 'Lane', 'Dunn', 'Pearce', 'Sutton', 'Marsh', 'Payne', 'Quinn', 'Rowe', 'Ellis', 'Holmes', 'Chapman', 'Webb', 'Mills', 'Shaw', 'Lloyd'];
  // ACMA's fictional mobile range only
  const MOBILES = ['0491570006', '0491570156', '0491570157', '0491570158', '0491570159', '0491570110', '0491570313', '0491570737', '0491571266', '0491571491', '0491571804', '0491572549', '0491572665', '0491572983', '0491573770', '0491573087', '0491574118', '0491574632', '0491575254', '0491575789', '0491576398', '0491576801', '0491577426', '0491577644', '0491578957', '0491578148', '0491578888', '0491579212', '0491579760', '0491579455'];
  const intl = m => '+61' + m.slice(1);
  const STREETS = ['High St', 'Wattle St', 'Banksia Ct', 'Station St', 'Church St', 'Ironbark Rd', 'Gum Tree Dr', 'Quartz St', 'Reef Ct', 'Miners Way', 'Golden Ave', 'Creek Rd', 'Hilltop Cres', 'Acacia Pl', 'Bluegum Ct', 'Sovereign St', 'Nugget Ln', 'Wellington St', 'Victoria St', 'Railway Pde', 'Myrtle St', 'Lily St', 'Sandhurst Rd', 'Bridge St'];
  const TOWNS = {
    main: [['Bendigo', '3550'], ['Quarry Hill', '3550'], ['Long Gully', '3550'], ['North Bendigo', '3550'], ['Ironbark', '3550'], ['Golden Square', '3555'], ['Eaglehawk', '3556'], ['Epsom', '3551'], ['Huntly', '3551'], ['California Gully', '3556']],
    kf: [['Kangaroo Flat', '3555'], ['Golden Square', '3555'], ['Maiden Gully', '3551'], ['Big Hill', '3555'], ['Lockwood', '3551'], ['Marong', '3515']],
    strath: [['Strathdale', '3550'], ['Kennington', '3550'], ['Strathfieldsaye', '3551'], ['Junortoun', '3551'], ['Spring Gully', '3550'], ['Flora Hill', '3550']],
  };
  const quadrantOf = last => { const c = last.replace(/^(O'|Van Der |De )/, '')[0].toUpperCase(); return c <= 'F' ? 'A-F' : c <= 'L' ? 'G-L' : c <= 'R' ? 'M-R' : 'S-Z'; };

  /* ---------- staff (invented) ---------- */
  // pat: worked hours Mon..Sat; cph: wages + super an hour; nc: salaried, doesn't clock on (spread over weekdays)
  const STAFF = [
    { id: 4101, name: 'Raj Patel', sec: 'plant_shared', loc: 105, nc: true, salary_pw: 1690, role: 'Production Manager' },
    { id: 4102, name: 'Linh Tran', sec: 'shirts', loc: 101, pat: [7.6, 7.6, 7.6, 7.6, 7.6, 0], cph: 33.8, start: [6, 30] },
    { id: 4103, name: 'Amira Haddad', sec: 'shirts', loc: 101, pat: [5, 0, 5, 0, 5, 3], cph: 31.2, start: [7, 0], change: .65 },
    { id: 4104, name: 'Tom O\'Brien', sec: 'dc_production', loc: 102, pat: [7.6, 7.6, 7.6, 7.6, 7.6, 0], cph: 36.4, start: [6, 30] },
    { id: 4105, name: 'Grace Liu', sec: 'pressing', loc: 103, pat: [7, 7, 7, 7, 6, 0], cph: 33.1, start: [7, 0] },
    { id: 4106, name: 'Daniel Romano', sec: 'pressing', loc: 103, pat: [5, 5, 0, 5, 5, 0], cph: 31.6, start: [7, 30], change: .6 },
    { id: 4107, name: 'Hannah Brooks', sec: 'pressing', loc: 103, pat: [0, 5, 5, 5, 0, 5], cph: 30.9, start: [8, 0], change: .5 },
    { id: 4108, name: 'Sione Taufa', sec: 'wash_fold', loc: 104, pat: [7, 6.5, 6.5, 6.5, 6.5, 0], cph: 33.5, start: [6, 0] },
    { id: 4109, name: 'Chloe Martin', sec: 'wash_fold', loc: 104, pat: [0, 0, 4, 4, 4, 0], cph: 22.4, start: [15, 30], generic: .5, change: .7 },
    { id: 4110, name: 'Ben Carter', sec: 'plant_shared', loc: 105, pat: [0, 0, 0, 0, 4, 5], cph: 21.8, start: [15, 30], generic: .6 },
    { id: 4111, name: 'Wayne Fletcher', sec: 'delivery', loc: 106, pat: [5, 0, 5, 0, 5, 0], cph: 34.2, start: [8, 0] },
    { id: 4113, name: 'Fiona McKenzie', sec: 'admin', loc: 108, pat: [4, 0, 4, 0, 4, 0], cph: 38.9, start: [9, 0] },
    { id: 4114, name: 'Rosa Esposito', sec: 'alterations', loc: 112, store: 'main', pat: [6, 6, 0, 6, 6, 0], cph: 32.4, start: [9, 0] },
    { id: 4115, name: 'Tash Nguyen', sec: 'store_service', loc: 111, store: 'main', nc: true, salary_pw: 1265, role: 'Retail Manager' },
    { id: 4116, name: 'Mia Kowalski', sec: 'store_service', loc: 111, store: 'main', pat: [6, 0, 6, 6, 6, 0], cph: 31.4, start: [7, 30] },
    { id: 4117, name: 'Lachlan Reid', sec: 'store_service', loc: 111, store: 'main', pat: [0, 0, 0, 0, 0, 5.5], cph: 39.2, start: [8, 30], casual: true },
    { id: 4118, name: 'Priya Sharma', sec: 'store_service', loc: 121, store: 'kf', pat: [7.5, 7.5, 7.5, 7.5, 0, 0], cph: 31.8, start: [7, 30] },
    { id: 4119, name: 'Jordan Blake', sec: 'store_service', loc: 121, store: 'kf', pat: [0, 0, 5, 0, 7.5, 5.5], cph: 32.6, start: [8, 0] },
    { id: 4120, name: 'Ellie Watson', sec: 'store_service', loc: 131, store: 'strath', pat: [5.5, 5.5, 5.5, 5.5, 5.5, 0], cph: 31.4, start: [8, 30] },
    { id: 4121, name: 'Sam Okafor', sec: 'store_service', loc: 131, store: 'strath', pat: [0, 0, 0, 0, 3, 4.5], cph: 39.2, start: [9, 0], casual: true },
  ];
  const STAFF_BY_ID = Object.fromEntries(STAFF.map(s => [s.id, s]));
  // who serves at each counter, by weekday (Mon..Sat), for "served by" on orders and discounts
  const COUNTER = { main: [[4115, 4116], [4115], [4115, 4116], [4115, 4116], [4115, 4116], [4117]], kf: [[4118], [4118], [4118, 4119], [4118], [4119], [4119]], strath: [[4120], [4120], [4120], [4120], [4120, 4121], [4121]] };
  const ROSTER_CHANGE = dn('2026-09-07'); // the plant roster change: fewer part-time hours, same work

  /* ---------- commercial accounts (invented businesses) ---------- */
  // base: inc GST a week (2025 level); mix: share by service; pattern shapes the year; story sets the recent weeks
  const ACCOUNTS = [
    { name: 'Quartz Reef Hotel', seg: 'Hotel', store: 'main', base: 1180, mix: { L: .85, D: .15 } },
    { name: 'Myrtle Creek Aged Care', seg: 'Aged care', store: 'main', base: 1520, mix: { L: .8, U: .2 }, story: 'down' },
    { name: 'Lake Weeroona Motor Inn', seg: 'Motel', store: 'main', base: 830, mix: { L: 1 }, grow: .04 },
    { name: 'Ridgeline Uniform Services', seg: 'Uniform hire', store: 'main', base: 880, mix: { U: .85, D: .15 }, story: 'up' },
    { name: 'Northgate Private Hospital - Kitchen', seg: 'Hospital', store: 'main', base: 760, mix: { U: .6, L: .4 } },
    { name: 'Pall Mall Suites', seg: 'Hotel', store: 'main', base: 610, mix: { L: 1 } },
    { name: 'Gold Track Racing Club', seg: 'Racecourse', store: 'main', base: 170, mix: { L: .6, D: .4 }, pattern: 'racing' },
    { name: 'Rosella Ridge Function Centre', seg: 'Events', store: 'main', base: 430, mix: { L: .9, D: .1 }, story: 'stopped' },
    { name: 'Bullock Creek Caravan Park', seg: 'Caravan park', store: 'kf', base: 210, mix: { L: 1 }, pattern: 'summer', story: 'lost' },
    { name: 'Golden Gully Football Netball Club', seg: 'Sport', store: 'kf', base: 390, mix: { U: 1 }, pattern: 'footy' },
    { name: 'Huntly Little Learners Childcare', seg: 'Childcare', store: 'main', base: 195, mix: { L: 1 }, story: 'new' },
    { name: 'Eppalock Lakeside Lodge', seg: 'Accommodation', store: 'strath', base: 360, mix: { L: 1 }, monthly: true, pattern: 'summer' },
    { name: 'Coppersmith Vineyard Restaurant', seg: 'Hospitality', store: 'strath', base: 255, mix: { L: .7, D: .3 }, monthly: true },
    { name: 'Strathfieldsaye Physio & Pilates', seg: 'Health', store: 'strath', base: 95, mix: { L: 1 } },
    { name: 'Hopetoun Street Medical', seg: 'Health', store: 'main', base: 80, mix: { U: 1 } },
    { name: 'Sharp & Co Barbers', seg: 'Beauty', store: 'kf', base: 62, mix: { L: 1 } },
    { name: 'Cedar & Salt Day Spa', seg: 'Beauty', store: 'main', base: 145, mix: { L: 1 } },
    { name: 'Spring Gully Dental', seg: 'Health', store: 'strath', base: 72, mix: { U: 1 } },
    { name: 'Ironclad Fitness', seg: 'Gym', store: 'kf', base: 185, mix: { L: 1 } },
    { name: 'Gully Paws Vet Clinic', seg: 'Health', store: 'kf', base: 112, mix: { L: .7, U: .3 } },
    { name: 'Long Gully Bakehouse', seg: 'Hospitality', store: 'main', base: 58, mix: { U: 1 } },
    { name: 'Goldmine Lane Cafe', seg: 'Hospitality', store: 'kf', base: 88, mix: { L: 1 } },
    { name: 'Whipstick Valley Primary School', seg: 'School', store: 'main', base: 75, mix: { U: 1 }, monthly: true, pattern: 'school' },
    { name: 'Sandhurst Theatre Company', seg: 'Arts', store: 'main', base: 120, mix: { D: 1 }, pattern: 'lumpy' },
    { name: 'Junortoun Equestrian Centre', seg: 'Sport', store: 'strath', base: 90, mix: { L: 1 }, monthly: true, pattern: 'lumpy' },
  ];
  const MIX_SVC = { L: 'Commercial Linen', U: 'Commercial Uniforms', D: 'Commercial Dry Cleaning' };
  const COMMERCIAL_TARGET_2025 = 9800; // inc GST a week, every account bar restoration

  // each customer's referral code: six letters and digits, stable for the customer id
  const refCode = id => { const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let h = hashStr(id), s = ''; for (let i = 0; i < 6; i++) { s += A[h % A.length]; h = (Math.floor(h / A.length) ^ hashStr(s + id)) >>> 0; } return s; };


  // the names people see for each message (Marketing > Queue & results, the report, a customer's history)
  const OFFER_NAMES = ['20% off your next order', 'Doonas and blankets 40% off', 'Alterations and repairs 20% off', 'Curtains 15% off', 'Shirts: 6 for the price of 5', 'Wedding and evening wear 20% off'];
  const MESSAGE_NAMES = { offer_low: 'Low spenders: 20% off 3+ items', welcome_1: 'Welcome: 10% off the second visit', lapsing: 'Lapsing nudge', winback: 'Win-back: 25% off', uncollected: 'Uncollected work reminder', review_request: 'Google review ask', draw_winner: '$200 draw winner', referral_invite: 'Refer a friend: $20 each', announcement: 'Announcement' };
  function messageName(key, camp) {
    const m = /^offer_s(\d)/.exec(key || '');
    if (m) return `Offer ${m[1]}: ${OFFER_NAMES[+m[1] - 1]}`;
    return MESSAGE_NAMES[key] || (key === 'custom' && camp ? camp.name : key);
  }

  // Measured results should read like a working programme: each message with a held-back group ends up a modest,
  // believable amount ahead (about $1.30 to $2.30 extra sales per text, so roughly $9 to $15 back per $1 of SMS).
  // Small held-back groups are noisy, so where luck puts a group too far behind or ahead, a few orders are added
  // (to the texted customers, or to the held-back ones) inside the text's window.
  function balanceResults(retail, sends) {
    const custById = new Map(retail.map(c => [c.id, c]));
    const sendDays = new Map();
    for (const s of sends) if (s.customer_id && !['pending', 'queued', 'cancelled'].includes(s.status) && s.category !== 'test') { let a = sendDays.get(s.customer_id); if (!a) sendDays.set(s.customer_id, a = []); a.push(s._d); }
    for (const a of sendDays.values()) a.sort((x, y) => x - y);
    const windowEnd = s => { const nx = (sendDays.get(s.customer_id) || []).find(d => d > s._d); return Math.min(s._d + (s._window || 14), nx ?? Infinity, ASOF); };
    const salesIn = (c, a, b) => { let t = 0; for (const v of c.visits) if (v.d > a && v.d <= b) t += v.v; return t; };
    const groups = new Map();
    for (const s of sends) { if (!['sent', 'held'].includes(s.status) || !custById.has(s.customer_id)) continue; const k = (s.campaign_id || '') + '|' + s._resultKey; let g = groups.get(k); if (!g) groups.set(k, g = []); g.push(s); }
    const rr = makeRng('balance');
    const addOrders = (list, need, redeem) => {
      for (let guard = 0; need > 0 && guard < 4000; guard++) {
        const s = rr.pick(list), c = custById.get(s.customer_id), to = windowEnd(s);
        if (to - s._d < 2) continue;
        const d = nextOpen(s._d + 1 + Math.floor(rr() * (to - s._d - 1)));
        if (d > to) continue;
        const v = { d, v: Math.max(18, (c.base || 45) * rr.logn(.3)), redeem: redeem ? s._redeem : null, lift: !!redeem };
        c.visits.push(v); need -= v.v;
      }
    };
    // groups share customers, so a few passes settle them all
    const targets = new Map([...groups.keys()].map(k => [k, 1.3 + rr() * 1.0]));
    for (let pass = 0; pass < 4; pass++) for (const [k, g] of groups) {
      const held = g.filter(s => s.status === 'held'), sent = g.filter(s => s.status === 'sent');
      if (held.length < 15 || !sent.length) continue;
      const mean = a => a.reduce((t, s) => t + salesIn(custById.get(s.customer_id), s._d, windowEnd(s)), 0) / a.length;
      const target = targets.get(k), diff = mean(sent) - mean(held);
      if (diff < target * .9) addOrders(sent, (target - diff) * sent.length, true);
      else if (diff > target * 1.4) addOrders(held, (diff - target) * held.length, false);
    }
    for (const c of retail) c.visits.sort((a, b) => a.d - b.d);
  }

  // year-on-year targets by store and week (retail sales)
  const YOY = {
    main: d => d < dn('2026-01-01') ? .03 : .085,
    kf: d => d < dn('2026-01-01') ? .03 : .03,
    strath: d => d < dn('2026-01-01') ? .012 : d < dn('2026-03-15') ? .01 - .07 * (d - dn('2026-01-01')) / 73 : -.065,
  };
  const LAST_WEEKS_NOISE = [.012, -.008, .021, .004]; // the four latest weeks sit close to the target, not on it
  function steerYoy(orders) {
    for (const st of STORES) {
      const mine = orders.filter(o => o.st === st && !o.cust.commercial);
      const week = new Map(); // week end -> [orders]
      for (const o of mine) { const w = weekEnd(o.d); const a = week.get(w); if (a) a.push(o); else week.set(w, [o]); }
      const total = w => { let s = 0; for (const o of week.get(w) || []) for (const l of o.lines) s += l.sales; return s; };
      const first = weekEnd(D0) + 364, split = weekEnd(dn('2026-01-01'));
      const scale = (w, f) => { for (const o of week.get(w) || []) for (const l of o.lines) l.sales *= Math.min(1.3, Math.max(.75, f)); };
      // two passes (the second half of 2025 against 2024, then 2026 against the adjusted 2025); factors in a pass come from one snapshot
      for (const [from, to] of [[first, split - 7], [split, ASOF]]) {
        const snap = new Map(); for (let w = from - 364 - 42; w <= to; w += 7) snap.set(w, total(w));
        const f = new Map();
        for (let w = from; w <= to; w += 7) {
          let a = 0, b = 0;
          for (let k = -6; k <= 6; k++) { const x = w + k * 7; if (x < from || x > to) continue; a += snap.get(x) || 0; b += snap.get(x - 364) || 0; }
          f.set(w, b && a ? (1 + YOY[st.key](w)) * b / a : 1);
        }
        for (const [w, x] of f) scale(w, x);
      }
      for (let late = 0; late < 4; late++) { const w = ASOF - late * 7, ly = total(w - 364), cur = total(w); if (ly && cur) scale(w, Math.min(1.07, Math.max(.93, (1 + YOY[st.key](w) + LAST_WEEKS_NOISE[late]) * ly / cur))); }
    }
  }

  /* ================================================================================================= */
  function build() {
    const t0 = (typeof performance !== 'undefined' ? performance.now() : 0);
    const T = {}; // tables
    const uid = makeRng('ids');

    /* ---------- 1. retail customers and their visits ---------- */
    const customers = [];
    const nameRng = makeRng('names');
    const usedNames = new Set();
    function newCustomer(st, type, firstDay, rr) {
      let first, last, female, key;
      do { female = nameRng() < .54; first = nameRng.pick(female ? FIRST_F : FIRST_M); last = nameRng.pick(LAST); key = st.key + first + last; } while (usedNames.has(key) && nameRng() < .97);
      usedNames.add(key);
      const [town, pc] = nameRng.pick(TOWNS[st.key]);
      const hasEmail = nameRng() < .72, hasMobile = nameRng() < .95;
      const c = {
        id: uid.uuid(), st, type, first, last, full: `${first} ${last}`, town, postcode: pc,
        address1: `${nameRng.int(1, 140)} ${nameRng.pick(STREETS)}`,
        mobile: hasMobile ? nameRng.pick(MOBILES) : null,
        email: hasEmail ? `${first}.${last}`.toLowerCase().replace(/[^a-z.]/g, '') + (nameRng() < .5 ? nameRng.int(1, 99) : '') + '@example.com' : null,
        base: { oneoff: 29, casual: 31, regular: 36, vip: 49 }[type] * rr.logn(.25),
        shirtBias: type === 'vip' ? 1.5 + rr() * 2.5 : .3 + rr() * 1.4, altBias: .4 + rr() * 1.3,
        visits: [], firstDay, commercial: false, posFirst: null, days: null, cum: null, row: null, acc: null,
      };
      customers.push(c);
      return c;
    }
    function visitsFor(c, rr, initial) {
      const st = c.st;
      const intensity = d => season(d) * trend(st, d);
      const val = d => Math.max(9, c.base * rr.logn(.4) * (season(d) > 1.06 ? 1.04 : 1) * (/-0[5-8]-/.test(isoOf(d)) ? 1.05 : 1));
      if (c.type === 'oneoff') { c.visits.push({ d: c.firstDay, v: val(c.firstDay) }); return; }
      const gapMean = { casual: 70, regular: 18 + rr() * 20, vip: 7 + rr() * 7 }[c.type];
      const life = c.type === 'casual' ? Infinity : -Math.log(1 - rr()) * (c.type === 'vip' ? 1500 : 1400);
      const maxVisits = c.type === 'casual' ? rr.int(2, 6) : Infinity;
      let d = c.firstDay;
      if (initial) d = nextOpen(D0 + Math.floor(rr() * gapMean * 1.3));
      c.firstDay = d;
      const end = Math.min(ASOF, d + life);
      while (d <= end && c.visits.length < maxVisits) {
        c.visits.push({ d, v: val(d) });
        const gap = gapMean * rr.logn(.5) / intensity(d);
        d = dayInWeek(rr, d + Math.max(2, Math.round(gap)));
      }
    }
    (() => {
    for (const st of STORES) {
      const rr = makeRng('visits:' + st.key);
      // customers already on the books when the loaded history starts
      // sized to the steady state (arrivals x share x average life), so the population doesn't drift up or down
      const pool = [['regular', Math.round(st.acq * .155 * 200)], ['vip', Math.round(st.acq * .035 * 214)], ['casual', Math.round(st.acq * .28 * 22)]];
      for (const [type, n] of pool) for (let i = 0; i < n; i++) {
        const c = newCustomer(st, type, D0, rr);
        c.posFirst = D0 - rr.int(120, 4200);
        visitsFor(c, rr, true);
      }
      // new customers, arriving with the season
      for (let d = D0; d <= ASOF; d++) {
        if (isClosed(d)) continue;
        const n = rr.poisson(st.acq / 6 * season(d) * DOW_W[dow(d)] / 1.008 * (st.key === 'strath' && d > dn('2026-03-01') ? .86 : 1));
        for (let k = 0; k < n; k++) {
          const type = rr.weighted(['oneoff', 'casual', 'regular', 'vip'], [.53, .28, .155, .035]);
          const c = newCustomer(st, type, d, rr);
          c.posFirst = d;
          visitsFor(c, rr, false);
        }
      }
    }
    })();
    // a few named customers carry the story on screen
    const story = {};

    /* ---------- 2. commercial accounts ---------- */
    const accRng = makeRng('accounts');
    const accounts = ACCOUNTS.map((a, i) => {
      const st = STORE_BY_KEY[a.store];
      const c = {
        id: uid.uuid(), st, type: 'account', first: null, last: null, full: a.name.toUpperCase(), town: TOWNS[a.store][0][0], postcode: TOWNS[a.store][0][1],
        address1: `${accRng.int(2, 90)} ${accRng.pick(STREETS)}`, mobile: accRng.pick(MOBILES), email: 'accounts@' + a.name.toLowerCase().replace(/[^a-z]+/g, '') + '.example.com',
        visits: [], commercial: true, acc: a, contact_id: uid.uuid(), accountRef: 'AR' + (1100 + i * 7), posFirst: D0 - accRng.int(200, 3000),
      };
      customers.push(c);
      a.cust = c;
      return c;
    });
    (() => {
    for (const c of accounts) {
      const a = c.acc, rr = makeRng('acc:' + a.name);
      for (let we = weekEnd(D0); we <= ASOF; we += 7) {
        const m = +isoOf(we).slice(5, 7);
        let amt = a.base * (1 + (a.grow || 0) * (we - dn('2025-07-01')) / 365) * rr.logn(.12);
        if (a.pattern === 'racing') amt *= (m === 10 || m === 11) ? 5.2 : m === 1 || m === 3 ? 1.6 : 1;
        if (a.pattern === 'summer') amt *= (m === 12 || m <= 2) ? 1.6 : (m >= 6 && m <= 8) ? .55 : 1;
        if (a.pattern === 'footy') amt *= (m >= 4 && m <= 8) || (m === 9 && +isoOf(we).slice(8) <= 20) ? 1.25 : 0;
        if (a.pattern === 'school') amt *= [1, 7, 12].includes(m) ? .2 : 1;
        if (a.pattern === 'lumpy') amt *= a.resto ? (rr() < .2 ? 0 : 1.25 * rr.logn(.3)) : rr() < .45 ? 0 : 1.8 * rr.logn(.5);
        if (season(we) < .7) amt *= .45; // Christmas closures
        if (a.story === 'down' && we > dn('2026-10-04')) amt *= .47;
        if (a.story === 'up' && we > dn('2026-10-11')) amt *= 1.5;
        if (a.story === 'stopped' && we > dn('2026-10-04')) amt = 0;
        if (a.story === 'lost' && we > dn('2026-03-29')) amt = 0;
        if (a.story === 'new' && we < dn('2026-09-20')) amt = 0;
        if (amt < 15) continue;
        // drop-offs: one or two a week
        const two = amt > 500;
        const days = two ? [we - 6, we - 3] : [we - (rr() < .5 ? 6 : 4)];
        for (const d of days) c.visits.push({ d: nextOpen(d), v: amt / days.length, acc: true });
      }
    }
    })();

    /* ---------- per-customer helpers over visits ---------- */
    const retail = customers.filter(c => !c.commercial);
    (() => {
    for (const c of customers) c.visits.sort((a, b) => a.d - b.d);
    })();
    const prep = c => { c.days = c.visits.map(v => v.d); c.cum = []; let s = 0; for (const v of c.visits) { s += v.v; c.cum.push(s); } };
    retail.forEach(prep);
    const before = (c, D) => { let lo = 0, hi = c.days.length; while (lo < hi) { const m = (lo + hi) >> 1; if (c.days[m] < D) lo = m + 1; else hi = m; } return lo; };
    const stateAt = (c, D) => { const n = before(c, D); return { n, last: n ? c.days[n - 1] : null, spend: n ? c.cum[n - 1] : 0 }; };
    const groupOf = c => hashStr(c.id) % 6;

    /* ---------- 3. marketing: offer cycles, flows, one-offs, with lift for the people texted ---------- */
    const mk = makeRng('marketing');
    const sends = [];
    const liftVisits = []; // [customer, visit]
    const SETTINGS = { cost: .075, segs: 2 };
    const campaigns = [];
    const mkCamp = o => { const c = { id: uid.uuid(), org_id: ORG_ID, kind: 'custom', status: 'approved', template_key: null, body: null, segment: null, notes: null, created_by: USER_ID, created_at: null, approved_by: USER_ID, approved_at: null, starts_on: null, program_id: null, ...o }; campaigns.push(c); return c; };
    const HEAD = 'Karen from Main St Dry Cleaners here.', FOOT = 'Reply STOP to opt out.';
    const render = (body, c, extra = {}) => body.replace(/\{(first_name|store|ends|code|review_url)\}/g, (m, k) => k === 'first_name' ? (c.first || 'there') : k === 'store' ? c.st.name : k === 'review_url' ? 'g.page/r/mainstdc/review' : (extra[k] || '')).replace(/^(Hi [^,]+,)\s*/, `$1 ${HEAD} `) + ' ' + FOOT;
    const fmtShort = d => { const x = new Date(d * DAY); return `${x.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][x.getUTCMonth()]}`; };
    let sid = 1;
    // the 10% hold-back is stratified: held-back customers are about as likely to have come in anyway as the
    // customers texted, so small groups don't swing the measured result on luck alone
    const holdStats = new Map();
    function holdBack(c, D, o) {
      if (o.noControl || o.status) return false;
      const key = (o.camp?.id || '') + (o.resultKey || o.key);
      const st = holdStats.get(key) || { n: 0, nat: 0, hn: 0, hnat: 0 }; holdStats.set(key, st);
      const n = c.days ? before(c, D + 1) : 0, nat = !!(c.days && c.days[n] != null && c.days[n] <= D + (o.window || 14));
      st.n++; if (nat) st.nat++;
      let hold = mk() < .1;
      if (hold && st.hn >= 3) { const want = st.nat / st.n, have = st.hnat / st.hn; if ((nat && have > want) || (!nat && have < want)) hold = false; }
      if (!hold && st.hn < st.n * .1 - 1) { const want = st.nat / st.n, have = st.hn ? st.hnat / st.hn : want; if ((nat && have <= want) || (!nat && have >= want)) hold = true; }
      if (hold) { st.hn++; if (nat) st.hnat++; }
      return hold;
    }
    function addSend(c, D, o) {
      if (D >= TODAY && !o.status) return null; // nothing sent yet today (it's 9am)
      const control = holdBack(c, D, o);
      const failed = !control && mk() < .006;
      const s = {
        id: uid.uuid(), org_id: ORG_ID, store_id: c.st.id, customer_id: c.id, campaign_id: o.camp?.id || null, category: o.category, template_key: messageName(o.resultKey || o.key, o.camp),
        mobile: c.mobile ? intl(c.mobile) : null, body: o.body, is_marketing: o.marketing !== false, is_control: control,
        status: o.status || (control ? 'held' : failed ? 'failed' : 'sent'), scheduled_for: o.scheduled || null, provider: control ? null : 'twilio',
        provider_sid: control ? null : 'SM' + (sid++).toString(16).padStart(30, '0'), cost: control || o.status ? 0 : SETTINGS.cost * SETTINGS.segs, error: failed ? 'Unreachable destination handset' : null,
        created_at: stamp(D, 10, mk.int(0, 4)), sent_at: control || o.status || failed ? null : stamp(D, 10, mk.int(5, 25)), legacy_id: null, service_group: o.group || null, ab: o.ab || null,
        _d: D, _window: o.window, _redeem: o.redeem || null, _resultKey: o.resultKey || o.key,
      };
      sends.push(s);
      // what happened next: a share of the texted customers come in because of it, and some who'd have come anyway use the offer
      if (!control && !o.status && !failed && o.lift) {
        const lift = typeof o.lift === 'function' ? o.lift(c) : o.lift;
        if (mk() < lift) {
          const d = nextOpen(D + mk.int(1, Math.max(2, o.window - 2)));
          if (d <= ASOF) { const v = { d, v: Math.max(18, (c.base || 45) * mk.logn(.35) * 1.1), redeem: o.redeem, lift: true }; liftVisits.push([c, v]); }
        }
        if (o.redeem && mk() < .32) {
          const n = before(c, D + 1), nx = c.visits[n];
          if (nx && nx.d <= D + o.window && !nx.redeem) nx.redeem = o.redeem;
        }
      }
      return s;
    }

    // offer library and periods
    const OFFERS = [
      { slot: 1, name: '20% off your next order', group: null, pos: 'Offer - 20% off order', v: { vip: 'Hi {first_name}, thanks for being a regular. Take 20% off your next order at our {store} store. Show this text in store by {ends}.', casual: 'Hi {first_name}, it\'s been a little while. Take 20% off your next order at our {store} store. Show this text in store by {ends}.', lapsed: 'Hi {first_name}, we\'d love to see you back. 20% off your next order at our {store} store. Show this text in store by {ends}.' } },
      { slot: 2, name: 'Doonas and blankets 40% off', group: 'household', pos: 'Offer - Doonas 40%', v: { vip: 'Hi {first_name}, doonas and blankets are 40% off at our {store} store. Fresh bedding before the weather turns. Show this text in store by {ends}.', casual: 'Hi {first_name}, doonas and blankets are 40% off at our {store} store. Show this text in store by {ends}.', lapsed: 'Hi {first_name}, doonas and blankets 40% off at our {store} store. Show this text in store by {ends}.' } },
      { slot: 3, name: 'Alterations and repairs 20% off', group: 'repairs', pos: 'Offer - Repairs 20%', v: { vip: 'Hi {first_name}, hems, zips and alterations are 20% off at our {store} store. Show this text in store by {ends}.', casual: 'Hi {first_name}, got a hem or zip waiting? Repairs are 20% off at our {store} store. Show this text in store by {ends}.', lapsed: 'Hi {first_name}, repairs and alterations 20% off at our {store} store. Show this text in store by {ends}.' },
        b: { vip: 'Hi {first_name}, that hem or zip you\'ve been meaning to fix? ***20% off repairs*** at our {store} store. Show this text in store by {ends}.', casual: 'Hi {first_name}, ***20% off repairs and alterations*** at our {store} store. Show this text in store by {ends}.' }, ab: '*** emphasis on the offer' },
      { slot: 4, name: 'Curtains 15% off', group: 'curtains', pos: 'Offer - Curtains 15%', v: { vip: 'Hi {first_name}, curtains cleaned and pressed, 15% off at our {store} store. Show this text in store by {ends}.', casual: 'Hi {first_name}, give your curtains a refresh: 15% off at our {store} store. Show this text in store by {ends}.', lapsed: 'Hi {first_name}, curtains 15% off at our {store} store. Show this text in store by {ends}.' } },
      { slot: 5, name: 'Shirts: 6 for the price of 5', group: 'shirts', pos: 'Offer - Shirts 6 for 5', v: { vip: 'Hi {first_name}, bring in 6 shirts and pay for 5 at our {store} store. Show this text in store by {ends}.', casual: 'Hi {first_name}, 6 shirts for the price of 5 at our {store} store. Show this text in store by {ends}.', lapsed: 'Hi {first_name}, 6 shirts for the price of 5 at our {store} store. Show this text in store by {ends}.' } },
      { slot: 6, name: 'Wedding and evening wear 20% off', group: 'formal', pos: 'Offer - Formal 20%', v: { vip: 'Hi {first_name}, formal season is here: gowns, suits and evening wear 20% off at our {store} store. Show this text in store by {ends}.', casual: 'Hi {first_name}, evening wear and suits 20% off at our {store} store. Show this text in store by {ends}.', lapsed: 'Hi {first_name}, formal wear 20% off at our {store} store. Show this text in store by {ends}.' } },
    ];
    const LOW_BODY = 'Hi {first_name}, 20% off when you bring in 3 or more items at our {store} store. Show this text in store by {ends}.';
    const CYCLES = [['2026-01-05', '2026-02-28', 'sent'], ['2026-03-02', '2026-04-30', 'sent'], ['2026-05-04', '2026-06-30', 'sent'], ['2026-07-06', '2026-08-31', 'sent'], ['2026-09-07', '2026-11-01', 'sent'],
      ['2026-11-30', '2027-01-31', 'queued'], ['2027-02-01', '2027-03-31', 'draft'], ['2027-04-05', '2027-05-31', 'draft']].map(([a, b, s], i) => ({ id: uid.uuid(), org_id: ORG_ID, year: +a.slice(0, 4), cycle_no: i + 1, starts_on: a, ends_on: b, theme: null, variants: null, margin_floor_note: null, status: s, campaign_id: null, approved_by: s === 'draft' ? null : USER_ID, approved_at: s === 'draft' ? null : stamp(dn(a) - 9, 14, 12), created_at: stamp(dn(a) - 30, 9, 0), max_days: 365, filters: null }));
    const cycleName = c => { const a = new Date(dn(c.starts_on) * DAY), b = new Date(dn(c.ends_on) * DAY); const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']; return `${M[a.getUTCMonth()]}-${M[b.getUTCMonth()]} ${b.getUTCFullYear()}`; };
    const variantOf = (stt, D) => D - stt.last > 180 ? 'lapsed' : stt.spend >= 500 ? 'vip' : 'casual';
    CYCLES.forEach((cy, i) => {
      if (dn(cy.starts_on) < dn('2026-05-01')) return;
      const camp = mkCamp({ kind: 'offer', name: 'Offers ' + cycleName(cy), status: cy.status === 'draft' ? 'draft' : cy.status === 'queued' ? 'approved' : 'approved', created_at: cy.created_at, approved_at: cy.approved_at, starts_on: cy.starts_on });
      cy.campaign_id = camp.id;
      if (cy.status === 'draft') return;
      const D0c = dn(cy.starts_on), ends = fmtShort(dn(cy.ends_on));
      const waveDay = []; { let d = D0c; for (let w = 0; w < 6; w++) { d = nextOpen(d); waveDay.push(d); d++; } }
      for (const c of retail) {
        if (!c.mobile) continue;
        const st = stateAt(c, D0c);
        if (st.n < 3 || D0c - st.last > 365) continue;
        const g = groupOf(c), slot = ((i + g) % 6) + 1, D = waveDay[slot - 1], off = OFFERS[slot - 1];
        const avg = st.spend / st.n, low = avg < 30;
        const variant = variantOf(st, D);
        const useB = !low && off.b && off.b[variant] && cy.cycle_no === 5 && (hashStr(c.id + cy.id) & 1);
        const body = low ? LOW_BODY : (useB ? off.b[variant] : off.v[variant]);
        const key = low ? 'offer_low' : `offer_s${slot}_${variant}${useB ? '_b' : off.b && cy.cycle_no === 5 && off.b[variant] ? '_a' : ''}`;
        const queued = cy.status === 'queued';
        addSend(c, D, { camp, category: 'offer', key, resultKey: low ? 'offer_low' : `offer_s${slot}`, body: render(body, c, { ends }), window: 14, group: low ? null : off.group,
          redeem: low ? 'Offer - 20% off 3+ items' : off.pos, lift: useB ? .12 : off.b && cy.cycle_no === 5 ? .045 : .06, ab: off.b && cy.cycle_no === 5 && off.b[variant] && !low ? (useB ? 'B' : 'A') : null,
          status: queued ? 'queued' : null, scheduled: queued ? stamp(D, 10, 0) : null, noControl: false });
      }
    });

    // automated flows (switched on from 1 June 2026)
    const FLOW_FROM = dn('2026-06-01');
    const flowDefs = {
      onboarding: mkCamp({ kind: 'flow', name: 'onboarding', template_key: messageName('welcome_1'), notes: 'Three days after a new customer\'s first visit: a welcome and 10% off their second visit within 30 days.', created_at: stamp(FLOW_FROM - 3, 11, 0), approved_at: stamp(FLOW_FROM - 1, 16, 20) }),
      lapsing: mkCamp({ kind: 'flow', name: 'lapsing', template_key: messageName('lapsing'), notes: 'When a regular goes 1.5 times their usual gap without an order: a friendly nudge, no discount.', created_at: stamp(FLOW_FROM - 3, 11, 0), approved_at: stamp(FLOW_FROM - 1, 16, 20) }),
      winback: mkCamp({ kind: 'flow', name: 'winback', template_key: messageName('winback'), notes: 'The first time a customer with 2 or more visits reaches 180 days without an order: one text, 25% off their next dry clean, valid 30 days. 10% held back.', created_at: stamp(FLOW_FROM - 3, 11, 0), approved_at: stamp(FLOW_FROM - 1, 16, 20) }),
      lost: mkCamp({ kind: 'flow', name: 'lost', template_key: 'Lost customer: $10 off $30+', notes: 'The first time a retail customer reaches 90 days without an order: one text, $10 off an order of $30 or more within 30 days. 10% held back to measure it.', created_at: stamp(TODAY - 1, 15, 0), status: 'draft', approved_by: null, approved_at: null }),
      uncollected: mkCamp({ kind: 'flow', name: 'uncollected', template_key: messageName('uncollected'), notes: 'Work ready for 14 days and not collected: a reminder with the store\'s hours. Service message, not marketing.', created_at: stamp(FLOW_FROM - 3, 11, 0), approved_at: stamp(FLOW_FROM - 1, 16, 20) }),
      review: mkCamp({ kind: 'flow', name: 'review', template_key: messageName('review_request'), notes: 'Three days after a collection, for customers on their third visit or later: asks for a Google review. Once every six months at most.', created_at: stamp(FLOW_FROM - 3, 11, 0), status: 'draft', approved_by: null, approved_at: null }),
    };
    flowDefs.review.status = 'approved'; flowDefs.review.approved_by = USER_ID; flowDefs.review.approved_at = stamp(dn('2026-07-14'), 9, 40);
    const T_BODY = {
      welcome_1: 'Hi {first_name}, thanks for choosing our {store} store. As a welcome, take 10% off your next visit. Show this text in store by {ends}.',
      lapsing: 'Hi {first_name}, we haven\'t seen you at our {store} store for a while. We\'re open six days, and your next order can be ready the next day.',
      winback: 'Hi {first_name}, it\'s been six months! Come back to our {store} store and take 25% off your next order. Show this text in store by {ends}.',
      uncollected: 'Hi {first_name}, your order at our {store} store has been ready since {ready_date}. We\'re open Mon-Fri 7:30-6 and Sat 8:30-1.',
      review_request: 'Hi {first_name}, thanks for coming in to our {store} store. Would you leave us a quick Google review? {review_url}',
      draw_winner: 'Hi {first_name}, you\'ve won our $200 {month} draw at our {store} store! The credit is on your account for your next visit.',
      free_order: 'Hi {first_name}, you\'re one of our best customers at our {store} store, so your next order this month is on us. Show this text in store by {ends}.',
      referral_invite: 'Hi {first_name}, your Main St DC referral code is {code}. Share it with a friend: they get $20 off their first order with us, and you get $20 credit on your account too.',
      welcome_2: 'Hi {first_name}, a quick tip from our {store} store: shirts dropped before 9am Monday to Friday are ready the next day.',
    };
    const weekRange = (from, to) => { const out = []; for (let d = from; d <= to; d++) out.push(d); return out; };
    (() => {
    for (const c of retail) {
      if (!c.mobile) continue;
      // welcome: new customers since flows went on
      if (c.firstDay >= FLOW_FROM - 3 && c.firstDay <= ASOF - 3) {
        const D = nextOpen(c.firstDay + 3);
        if (D <= TODAY) addSend(c, D, { camp: flowDefs.onboarding, category: 'welcome', key: 'welcome_1', body: render(T_BODY.welcome_1, c, { ends: fmtShort(D + 30) }), window: 28, redeem: 'Welcome 10%', lift: .13 });
      }
      // win-back: six months since an order
      for (let k = 0; k < c.days.length; k++) {
        const next = c.days[k + 1] ?? Infinity, D = nextOpen(c.days[k] + 182);
        if (next > c.days[k] + 182 && D >= FLOW_FROM && D <= ASOF && c.cum[k] >= 150) addSend(c, D, { camp: flowDefs.winback, category: 'winback', key: 'winback', body: render(T_BODY.winback, c, { ends: fmtShort(D + 30) }), window: 21, redeem: 'Win-back 25%', lift: .1 });
      }
      // lapsing: a regular past 1.5x their usual gap
      if (c.days.length >= 5) {
        const gaps = []; for (let k = 1; k < c.days.length; k++) gaps.push(c.days[k] - c.days[k - 1]);
        const usual = gaps.slice().sort((a, b) => a - b)[gaps.length >> 1];
        if (usual <= 60) {
          let lastSent = -1e9;
          for (let k = 0; k < c.days.length; k++) {
            const next = c.days[k + 1] ?? Infinity, D = nextOpen(c.days[k] + Math.round(usual * 1.5));
            if (next > D && D >= FLOW_FROM && D <= ASOF && D - lastSent > 60 && D - c.days[k] < 150) { addSend(c, D, { camp: flowDefs.lapsing, category: 'lapsing', key: 'lapsing', body: render(T_BODY.lapsing, c), window: 21, lift: .015 }); lastSent = D; }
          }
        }
      }
      // review asks: after a collection, third visit or later, once in six months
      let lastAsk = -1e9;
      for (let k = 2; k < c.days.length; k++) {
        const D = nextOpen(c.days[k] + 3);
        if (D >= dn('2026-07-14') && D <= TODAY && D - lastAsk > 180 && mk() < .16) { addSend(c, D, { camp: flowDefs.review, category: 'review', key: 'review_request', body: render(T_BODY.review_request, c), window: 7, marketing: false, noControl: true }); lastAsk = D; }
      }
    }
    })();
    // uncollected reminders: a handful a week
    (() => {
    for (const D of weekRange(FLOW_FROM, ASOF)) {
      if (isClosed(D)) continue;
      for (let k = mk.poisson(.55); k > 0; k--) {
        const c = mk.pick(retail); if (!c.mobile) continue;
        const n = before(c, D - 13); if (!n) continue;
        addSend(c, D, { camp: flowDefs.uncollected, category: 'uncollected', key: 'uncollected', body: render(T_BODY.uncollected.replace('{ready_date}', fmtShort(D - 14)), c), window: 7, marketing: false, noControl: true, lift: .5 });
      }
    }
    })();
    // one-off campaigns
    const doona = mkCamp({ kind: 'custom', name: 'Winter doona drive: 40% off doonas', body: 'Hi {first_name}, winter\'s here: doonas and blankets 40% off at our {store} store this fortnight. Show this text in store by 15 Jun.', created_at: stamp(dn('2026-05-27'), 15, 2), approved_at: stamp(dn('2026-05-29'), 9, 10), starts_on: '2026-06-01' });
    const racing = mkCamp({ kind: 'custom', name: 'Spring racing: formal wear 20% off', body: 'Hi {first_name}, racing season is here. Suits, dresses and formal wear 20% off at our {store} store. Show this text in store by 26 Oct.', created_at: stamp(dn('2026-10-07'), 11, 30), approved_at: stamp(dn('2026-10-09'), 8, 50), starts_on: '2026-10-12' });
    (() => {
    const refer = mkCamp({ kind: 'custom', name: 'Refer a friend: $20 each', body: T_BODY.referral_invite, created_at: stamp(dn('2026-08-12'), 14, 0), approved_at: stamp(dn('2026-08-14'), 9, 0), starts_on: '2026-08-17' });
    for (const c of retail) {
      if (!c.mobile) continue;
      const st = stateAt(c, dn('2026-08-17')); if (st.n < 8 || dn('2026-08-17') - st.last > 120) continue;
      addSend(c, dn('2026-08-17'), { camp: refer, category: 'referral', key: 'referral_invite', resultKey: 'referral_invite', body: render(T_BODY.referral_invite, c, { code: refCode(c.id) }), window: 14, lift: .02 });
    }
    for (const [camp, D, share, redeem, grp] of [[doona, dn('2026-06-01'), .32, 'Offer - Doonas 40%', 'household'], [racing, dn('2026-10-12'), .34, 'Offer - Formal 20%', 'formal']]) {
      for (const c of retail) {
        if (!c.mobile) continue;
        const st = stateAt(c, D); if (st.n < 3 || D - st.last > 365) continue;
        if (hashStr(c.id + camp.id) % 100 >= share * 100) continue;
        addSend(c, D, { camp, category: 'custom', key: 'custom', resultKey: camp.name, body: render(camp.body, c), window: 14, redeem, group: grp, lift: .05 });
      }
    }
    })();
    // a draft one-off and an announcement waiting for approval (queued as pending)
    const xmas = mkCamp({ kind: 'announcement', name: 'Christmas and New Year trading hours', status: 'draft', approved_by: null, body: 'Hi {first_name}, our {store} store closes 24 Dec at 1pm and reopens 29 Dec. Last drop-off for Christmas is Saturday 19 Dec.', created_at: stamp(dn('2026-11-23'), 16, 45), starts_on: '2026-12-07' });
    mkCamp({ kind: 'custom', name: 'Low spenders: 20% off 3+ items', status: 'cancelled', approved_by: null, body: LOW_BODY.replace('{ends}', '31 Jan'), created_at: stamp(dn('2026-11-10'), 10, 5) });
    (() => {
    { let n = 0; for (const c of retail) { if (!c.mobile || n > 2900) continue; const st = stateAt(c, TODAY); if (st.n >= 1 && TODAY - st.last < 365) { n++; addSend(c, dn('2026-12-07'), { camp: xmas, category: 'announcement', key: 'announcement', body: render(xmas.body, c), window: 0, marketing: false, noControl: true, status: 'pending' }); } } }
    })();
    // test texts
    (() => {
    for (const [D, body] of [[dn('2026-11-16'), 'Hi Jen, Karen from Main St Dry Cleaners here. Take 20% off your next order at our Main Street store. Show this text in store by 31 Jan. Reply STOP to opt out.'], [dn('2026-11-16'), 'Hi Jen, Karen from Main St Dry Cleaners here. Doonas and blankets are 40% off at our Kangaroo Flat store. Show this text in store by 31 Jan. Reply STOP to opt out.'], [dn('2026-11-23'), 'Hi Jen, Karen from Main St Dry Cleaners here. Our Strathdale store closes 24 Dec at 1pm and reopens 29 Dec. Reply STOP to opt out.']]) {
      sends.push({ id: uid.uuid(), org_id: ORG_ID, store_id: null, customer_id: null, campaign_id: null, category: 'test', template_key: null, mobile: '+61491570110', body, is_marketing: false, is_control: false, status: 'sent', scheduled_for: null, provider: 'twilio', provider_sid: 'SM' + (sid++).toString(16).padStart(30, '0'), cost: .15, error: null, created_at: stamp(D, 11, 2), sent_at: stamp(D, 11, 4), legacy_id: null, service_group: null, ab: null, _d: D, _window: 0 });
    }
    })();
    // fold the extra visits the texts caused into each customer's history
    (() => {
    for (const [c, v] of liftVisits) c.visits.push(v);
    })();
    (() => {
    for (const c of retail) { c.visits.sort((a, b) => a.d - b.d); prep(c); }
    })();
    balanceResults(retail, sends);
    for (const c of retail) prep(c);

    /* ---------- loyalty: $200 draw and top-10% free order, Sep and Oct ---------- */
    const loy = makeRng('loyalty');
    const loyaltyPicks = [];
    const freeOrderWinners = [];
    (() => {
    for (const m of ['2026-09-01', '2026-10-01', '2026-08-01']) {
      const ms = dn(m), me = dn(isoOf(ms + 32).slice(0, 8) + '01') - 1;
      for (const st of STORES) {
        const inMonth = retail.filter(c => c.st === st && c.days.some(d => d >= ms && d <= me));
        const drawPool = inMonth.filter(c => new Set(c.days.filter(d => d >= ms && d <= me)).size >= 2);
        const top = inMonth.slice().sort((a, b) => b.cum[b.cum.length - 1] - a.cum[a.cum.length - 1]).slice(0, Math.max(1, Math.round(inMonth.length * .1)));
        const oct = m === '2026-10-01';
        const draw = loy.pick(drawPool), free = loy.pick(top);
        const conf = stamp(me + 6, 9, 30);
        loyaltyPicks.push({ id: uid.uuid(), org_id: ORG_ID, month: m, kind: 'draw', store_id: st.id, customer_id: draw.id, eligible: drawPool.length, redraws: st.key === 'strath' && oct ? 1 : 0, excluded: [], status: oct && st.key === 'kf' ? 'pending' : 'confirmed', sms_id: null, contacted_at: oct && st.key === 'kf' ? null : conf, credit_applied_at: oct && st.key !== 'main' ? null : conf, confirmed_by: oct && st.key === 'kf' ? null : USER_ID, confirmed_at: oct && st.key === 'kf' ? null : conf, created_at: stamp(me + 2, 8, 31) });
        loyaltyPicks.push({ id: uid.uuid(), org_id: ORG_ID, month: m, kind: 'free_order', store_id: st.id, customer_id: free.id, eligible: top.length, redraws: 0, excluded: [], status: oct && st.key === 'strath' ? 'pending' : 'confirmed', sms_id: null, contacted_at: oct && st.key === 'strath' ? null : conf, credit_applied_at: oct ? null : conf, confirmed_by: oct && st.key === 'strath' ? null : USER_ID, confirmed_at: oct && st.key === 'strath' ? null : conf, created_at: stamp(me + 2, 8, 31) });
        if (!(oct && st.key === 'strath')) freeOrderWinners.push([free, me + 1]);
        if (!(oct && st.key === 'kf')) addSend(draw, me + 7, { camp: null, category: 'loyalty', key: 'draw_winner', body: render(T_BODY.draw_winner.replace('{month}', new Date(ms * DAY).toLocaleDateString('en-AU', { month: 'long', timeZone: 'UTC' })), draw), window: 30, marketing: false, noControl: true });
      }
    }
    })();

    /* ---------- 4. orders and service lines ---------- */
    const lr = makeRng('lines');
    const orders = [];
    const seqByStore = { main: 104120, kf: 61540, strath: 42310 };
    const P2 = [...Array(60)].map((_, i) => String(i).padStart(2, '0'));
    let oseq = 0x3a91c0;
    const orderId = () => `7c1e9a40-55d3-4b8e-9f2a-${(oseq++ * 2654435761 >>> 0).toString(16).padStart(8, '0')}${P2[oseq % 60]}${P2[(oseq >> 6) % 60]}`.slice(0, 36);
    const SMALL_IDX = SMALL.map(x => x[0]), SMALL_W = SMALL.map(x => x[1]), SMALL_NAME = SMALL_IDX.map(i => SERVICES[i].name), WBUF = new Float64Array(SMALL.length);
    const svcPick = (c, m) => {
      let tot = 0;
      for (let k = 0; k < SMALL_IDX.length; k++) {
        const n = SMALL_NAME[k]; let w = SMALL_W[k];
        if (n === 'Shirts') w *= c.shirtBias;
        else if (n === 'Alterations & Repairs') w *= c.altBias;
        else if (n === 'Formal & Evening Wear' && (m >= 10 || m <= 2)) w *= 1.8;
        else if (n === 'Household' && m >= 5 && m <= 8) w *= 1.6;
        WBUF[k] = w; tot += w;
      }
      let u = lr() * tot;
      for (let k = 0; k < SMALL_IDX.length; k++) { u -= WBUF[k]; if (u <= 0) return SMALL_IDX[k]; }
      return SMALL_IDX[SMALL_IDX.length - 1];
    };
    function retailLines(c, v) {
      const d = v.d, m = +isoOf(d).slice(5, 7), lines = [];
      const big = (name, p, n) => { if (lr() < p) lines.push({ svc: SVC[name], pieces: n, sales: SERVICES[SVC[name]].price * n * (.95 + lr() * .1) }); };
      big('Doonas', m >= 5 && m <= 8 ? .07 : m === 9 || m === 4 ? .035 : .012, lr() < .7 ? 1 : 2);
      big('Wedding Gowns', m >= 9 || m <= 3 ? .0055 : .002, 1);
      big('Leather & Suede', m >= 5 && m <= 8 ? .008 : .004, 1);
      big('Curtains', m === 2 || m === 9 || m === 10 ? .022 : .007, lr.int(2, 6));
      const k = 1 + (lr() < .36 ? 1 : 0) + (lr() < .09 ? 1 : 0);
      const picked = [];
      for (let i = 0; i < k; i++) { const p = svcPick(c, m); if (!picked.includes(p)) picked.push(p); }
      const shares = picked.map(() => .4 + lr());
      let tot = 0; for (const x of shares) tot += x;
      for (let i = 0; i < picked.length; i++) {
        const price = SERVICES[picked[i]].price, pieces = Math.max(1, Math.round(v.v * shares[i] / tot / price));
        lines.push({ svc: picked[i], pieces, sales: pieces * price * (.93 + lr() * .14) });
      }
      return lines;
    }
    function makeOrder(c, v) {
      const st = c.st, dw = dow(v.d);
      const counter = COUNTER[st.key][Math.max(0, dw - 1)] || COUNTER[st.key][0];
      return {
        id: orderId(), cust: c, st, d: v.d, lines: c.commercial ? accountLines(c, v) : retailLines(c, v), redeem: v.redeem || null, lift: !!v.lift,
        time: dw === 6 ? `${P2[lr.int(8, 12)]}:${P2[lr.int(0, 59)]}` : `${P2[lr.int(7, 17)]}:${P2[lr.int(0, 59)]}`,
        emp: counter[Math.floor(lr() * counter.length)], no: `${st.pre}-${seqByStore[st.key]++}`, discount: 0, dname: null,
        sales: 0, pieces: 0, flagFull: false, addedLater: false, forceUnder: false, unknownCustomer: false,
      };
    }
    function accountLines(c, v) {
      const lines = [];
      for (const [k, share] of Object.entries(c.acc.mix)) {
        const s = SVC[MIX_SVC[k]], amt = v.v * share;
        lines.push({ svc: s, pieces: Math.max(1, Math.round(amt / SERVICES[s].price)), sales: amt });
      }
      return lines;
    }
    (() => {
    for (const c of customers) {
      for (const v of c.visits) {
        if (v.d > ASOF) continue;
        orders.push(makeOrder(c, v));
      }
    }
    })();
    // orders sit customer by customer, each customer's in date order (no global sort needed)
    const internalByCust = new Map();
    (() => {
    for (const o of orders) { const a = internalByCust.get(o.cust.id); if (a) a.push(o); else internalByCust.set(o.cust.id, [o]); }
    })();
    // calibrate: one factor per store for retail, one for commercial, so 2025 lands on the business's real-looking totals
    const Y25a = dn('2025-01-01'), Y25b = dn('2025-12-31'), WEEKS25 = 365 / 7;
    const sumBy = f => { let s = 0; for (const o of orders) if (o.d >= Y25a && o.d <= Y25b && f(o)) for (const l of o.lines) s += l.sales; return s; };
    (() => {
    for (const st of STORES) {
      const k = st.target2025 * WEEKS25 / sumBy(o => o.st === st && !o.cust.commercial);
      for (const o of orders) if (o.st === st && !o.cust.commercial) for (const l of o.lines) l.sales *= k;
      st.calib = k;
    }
    })();
    (() => {
    { const k = COMMERCIAL_TARGET_2025 * WEEKS25 / sumBy(o => o.cust.commercial && !o.cust.acc.resto); for (const o of orders) if (o.cust.commercial && !o.cust.acc.resto) for (const l of o.lines) l.sales *= k; }
    })();
    (() => {
    // steer each store's year-on-year to the story (a smooth 13-week factor, so the week-to-week noise stays):
    // Main Street up about 8%, Kangaroo Flat a little up, Strathdale soft since autumn 2026
    steerYoy(orders);
    for (const o of orders) { for (const l of o.lines) l.sales = Math.round(l.sales * 20) / 20; o.sales = Math.round(o.lines.reduce((a, l) => a + l.sales, 0) * 100) / 100; o.pieces = o.lines.reduce((a, l) => a + l.pieces, 0); }
    })();

    // Measured results, on the final order values: each message with a held-back group lands a modest amount ahead
    // (about $1.30 to $2.30 extra sales per text, roughly $9 to $15 back per $1 of SMS). Where a small held-back group
    // is too far behind or ahead by luck, an order or two is added inside the text's window.
    (() => {
      const rr = makeRng('balance-orders'), custById = new Map(retail.map(c => [c.id, c]));
      const sendDays = new Map();
      for (const s of sends) if (s.customer_id && !['pending', 'queued', 'cancelled'].includes(s.status) && s.category !== 'test') { let a = sendDays.get(s.customer_id); if (!a) sendDays.set(s.customer_id, a = []); a.push(s._d); }
      for (const a of sendDays.values()) a.sort((x, y) => x - y);
      const windowEnd = s => { const nx = (sendDays.get(s.customer_id) || []).find(d => d > s._d); return Math.min(s._d + (s._window || 14), nx ?? Infinity, ASOF); };
      const salesIn = (id, a, b) => { let t = 0; for (const o of internalByCust.get(id) || []) if (o.d > a && o.d <= b) t += o.sales; return t; };
      // each text's sales in its window, cached until that customer gets another order
      const cache = new Map(), sendsOf = new Map();
      for (const s of sends) if (s.customer_id) { let a = sendsOf.get(s.customer_id); if (!a) sendsOf.set(s.customer_id, a = []); a.push(s); }
      const outSales = s => { let v = cache.get(s); if (v == null) { v = salesIn(s.customer_id, s._d, windowEnd(s)); cache.set(s, v); } return v; };
      const groups = new Map();
      for (const s of sends) { if (!['sent', 'held'].includes(s.status) || !custById.has(s.customer_id) || s._d > ASOF) continue; const k = (s.campaign_id || '') + '|' + s._resultKey; let g = groups.get(k); if (!g) groups.set(k, g = []); g.push(s); }
      const add = (s, redeem) => {
        const c = custById.get(s.customer_id), to = Math.min(windowEnd(s), ASOF - 14); // keep the latest two weeks as they are
        if (to - s._d < 2) return 0;
        const d = nextOpen(s._d + 1 + Math.floor(rr() * (to - s._d - 1))); if (d > to) return 0;
        const want = Math.max(20, Math.min(90, (c.base || 45) * rr.logn(.25)));
        const o = makeOrder(c, { d, v: want, redeem: redeem ? s._redeem : null, lift: redeem });
        const tot = o.lines.reduce((a, l) => a + l.sales, 0) || 1;
        for (const l of o.lines) l.sales = Math.round(l.sales * want / tot * 20) / 20;
        o.sales = Math.round(o.lines.reduce((a, l) => a + l.sales, 0) * 100) / 100; o.pieces = o.lines.reduce((a, l) => a + l.pieces, 0);
        orders.push(o);
        const list = internalByCust.get(c.id) || []; list.push(o); list.sort((a, b) => a.d - b.d); internalByCust.set(c.id, list);
        for (const x of sendsOf.get(c.id) || []) cache.delete(x);
        return o.sales;
      };
      // also the slices the Monday report reads (last 4 and 13 weeks, per message and pooled), so those read right too
      const sets = new Map();
      for (const days of [91, 180]) {
        for (const [k, g] of groups) { const sub = g.filter(s => s._d > ASOF - days); if (sub.length < g.length && sub.filter(s => s.status === 'held').length >= 15) sets.set(k + '|' + days, sub); }
      }
      for (const [k, g] of groups) sets.set(k, g); // message groups last, so each ends up right
      const targets = new Map([...sets.keys()].map(k => [k, k.startsWith('pool') ? 1.5 + rr() * .5 : 1.3 + rr() * 1.0]));
      for (let pass = 0; pass < 4; pass++) for (const [k, g] of sets) {
        const held = g.filter(s => s.status === 'held'), sent = g.filter(s => s.status === 'sent');
        if (held.length < 4 || !sent.length) continue;
        const mean = a => a.reduce((t, s) => t + outSales(s), 0) / a.length;
        const ordered = s => outSales(s) > 0;
        // more of the texted customers order than of the held-back ones
        const rate = a => a.filter(ordered).length / a.length;
        const quiet = sent.filter(s => !ordered(s));
        for (let guard = 0; quiet.length && rate(sent) < rate(held) + .02 && guard < 400; guard++) add(quiet.splice(Math.floor(rr() * quiet.length), 1)[0], true);
        // and they spend a modest amount more per text
        if (held.length < 15) continue;
        const target = targets.get(k), diff = mean(sent) - mean(held);
        let need = 0, side = null;
        if (diff < target * .85) { need = (target - diff) * sent.length; side = sent; }
        else if (diff > target * 1.6 && !k.startsWith('pool')) { need = (diff - target) * held.length; side = held.filter(ordered); }
        if (side && side.length) for (let guard = 0; need > 0 && guard < 3000; guard++) need -= add(rr.pick(side), side === sent);
      }
    })();

    // the added orders nudge recent weeks up, so steer the year-on-year story once more and round again
    (() => {
      steerYoy(orders);
      // a wedding gown or two can swing a small store's average ticket for a week; keep the last eight weeks within 5% of the 12-week average
      for (const st of STORES) {
        const wk = new Map();
        for (const o of orders) if (o.st === st && !o.cust.commercial && o.d > ASOF - 7 * 20) { const w = weekEnd(o.d); let a = wk.get(w); if (!a) wk.set(w, a = []); a.push(o); }
        const tick = w => { const a = wk.get(w) || []; let t = 0; for (const o of a) for (const l of o.lines) t += l.sales; return a.length ? t / a.length : 0; };
        for (let w = ASOF - 7 * 7; w <= ASOF; w += 7) {
          let s = 0, n = 0; for (let k = 1; k <= 12; k++) { const x = tick(w - 7 * k); if (x) { s += x; n++; } }
          const avg = n ? s / n : 0, cur = tick(w); if (!avg || !cur) continue;
          const f = Math.min(1.05, Math.max(.95, cur / avg)) * avg / cur;
          for (const o of wk.get(w)) for (const l of o.lines) l.sales *= f;
        }
        // then line up the same weeks last year, so the latest weeks read as the store's story (leaves this year's weeks alone)
        const sum = w => { let t = 0; for (const o of orders) if (o.st === st && !o.cust.commercial && weekEnd(o.d) === w) for (const l of o.lines) t += l.sales; return t; };
        for (let late = 0; late < 4; late++) {
          const w = ASOF - 7 * late, cur = sum(w), ly = sum(w - 364); if (!cur || !ly) continue;
          const f = Math.min(1.25, Math.max(.8, cur / ((1 + YOY[st.key](w) + LAST_WEEKS_NOISE[late]) * ly)));
          for (const o of orders) if (o.st === st && !o.cust.commercial && weekEnd(o.d) === w - 364) for (const l of o.lines) l.sales *= f;
        }
      }
      for (const o of orders) { for (const l of o.lines) l.sales = Math.round(l.sales * 20) / 20; o.sales = Math.round(o.lines.reduce((a, l) => a + l.sales, 0) * 100) / 100; }
    })();

    /* ---------- discounts on orders (the 26 weeks the Coupons and Discounts report covers) ---------- */
    const dr = makeRng('discounts');
    const DISC_FROM = ASOF - 26 * 7 + 1;
    const PCT = { 'Offer - 20% off order': 20, 'Offer - Doonas 40%': 40, 'Offer - Repairs 20%': 20, 'Offer - Curtains 15%': 15, 'Offer - Shirts 6 for 5': 16.7, 'Offer - Formal 20%': 20, 'Offer - 20% off 3+ items': 20, 'Welcome 10%': 10, 'Win-back 25%': 25, 'VIP Shirts 30%': 30, 'Staff 25%': 25, 'Loyalty free order': 100 };
    const setDisc = (o, name, amount, extra = {}) => { o.dname = name; o.discount = Math.round(amount * 100) / 100; Object.assign(o, extra); };
    (() => {
    for (const o of orders) {
      if (o.cust.commercial || o.d < DISC_FROM) continue;
      const full = o.sales;
      if (o.redeem) { setDisc(o, o.redeem, full * PCT[o.redeem] / 100 / (1 - PCT[o.redeem] / 100)); continue; }
      const shirt = o.lines.find(l => SERVICES[l.svc].name === 'Shirts');
      if (o.cust.type === 'vip' && shirt && dr() < .55) { setDisc(o, 'VIP Shirts 30%', shirt.sales * .3 / .7); continue; }
      const jordan = o.emp === 4119;
      if (dr() < (jordan ? .085 : .026)) {
        const pct = jordan ? (dr() < .35 ? 25 + dr.int(0, 10) : 12 + dr.int(0, 8)) : 10 + dr.int(0, 2) * 5;
        setDisc(o, 'Counter discount', full * pct / (100 - pct));
        continue;
      }
      if (dr() < .004) { setDisc(o, 'Staff 25%', full / 3); continue; }
      if (dr() < .004) setDisc(o, 'SMS $10 off', 10);
    }
    })();
    // the loyalty free orders: the winner's next order is on the house
    (() => {
    for (const [c, from] of freeOrderWinners) {
      const o = (internalByCust.get(c.id) || []).find(x => x.d >= from + 6);
      if (o) { const full = o.sales; o.lines.forEach(l => { l.sales = 0; }); o.sales = 0; setDisc(o, 'Loyalty free order', full); }
    }
    })();
    // a few things the checks should catch
    (() => {
    {
      const recent = orders.filter(o => !o.cust.commercial && o.d > ASOF - 27 && !o.dname);
      const byEmp = id => recent.filter(o => o.emp === id);
      const j = byEmp(4119);
      const full1 = j[3]; if (full1) { const f = full1.sales; full1.lines.forEach(l => { l.sales = 0; }); full1.sales = 0; setDisc(full1, 'Counter discount', f, { flagFull: true }); }
      const lat = j[9]; if (lat) setDisc(lat, 'Counter discount', lat.sales * .25 / .75, { addedLater: true });
      const m1 = byEmp(4116)[5]; if (m1) setDisc(m1, 'SMS $10 off', 10, { forceUnder: true });
      const e1 = byEmp(4120)[7]; if (e1) setDisc(e1, 'Counter discount', e1.sales * .3 / .7);
      const l1 = byEmp(4117)[2]; if (l1) setDisc(l1, 'Counter discount', 48);
      // a walk-in the POS couldn't match to a customer
      for (const o of [recent[40], recent[160], recent[230]]) if (o) { setDisc(o, 'Counter discount', o.sales * .1 / .9); o.unknownCustomer = true; }
    }
    })();
    void dr;

    /* ---------- tables: org, stores, services ---------- */
    T.orgs = [{ id: ORG_ID, slug: 'main-st', name: 'Main St Dry Cleaners', timezone: 'Australia/Melbourne', sms_sender: 'MainStDC', created_at: '2026-10-01T09:00:00+10:00', orders_as_of: isoOf(ASOF), services_from: isoOf(D0), services_to: isoOf(ASOF) }];
    T.stores = STORES.map((s, i) => ({ id: s.id, org_id: ORG_ID, code: s.code, name: s.name, channel: 'retail', active: true, in_group: true, sort: i + 1, google_review_url: s.key === 'strath' ? null : `https://g.page/r/mainstdc-${s.code.replace('_', '')}/review`, created_at: '2026-10-01T09:00:00+10:00', loyalty_enabled: true, labour_parent_id: null, repairs_in_house: true, repairs_hub: s.key === 'main' }));
    T.services = SERVICES.map(s => ({ org_id: ORG_ID, name: s.name, channel: s.channel, section: s.section, confirmed: true, offer_group: s.group, labour_exclude: false }));
    T.store_aliases = STORES.map(s => ({ org_id: ORG_ID, alias: 'Main St Dry Cleaners - ' + s.name, store_id: s.id }));
    T.platform_admins = [{ user_id: USER_ID }];
    T.memberships = [{ id: uid.uuid(), user_id: USER_ID, org_id: ORG_ID, role: 'org_admin', store_id: null, full_name: 'Karen White', created_at: '2026-10-01T09:00:00+10:00' }];
    T.invites = [];

    /* ---------- customer_orders and the customer view ---------- */
    const statusRng = makeRng('status');
    // Customer Orders rows are only read on a customer's page, so they're built the first time they're asked for
    let coRows = null;
    Object.defineProperty(T, 'customer_orders', { enumerable: true, configurable: true, get() {
      if (coRows) return coRows;
      coRows = orders.map(o => {
        const age = ASOF - o.d, h = hashStr(o.id), u1 = (h & 0xffff) / 65536, u2 = (h >>> 16) / 65536;
        let status = 'Picked Up', picked = o.d + Math.min(age, 1 + Math.floor(u1 * 9));
        if (age < 3) { status = u2 < .55 ? 'In Process' : 'Ready'; picked = null; }
        else if (age < 10 && u2 < .35) { status = 'Ready'; picked = null; }
        else if (age < 30 && u2 < .015) { status = 'Ready'; picked = null; }
        if (o.cust.commercial) { status = 'Picked Up'; picked = Math.min(ASOF, o.d + 2); }
        return { id: o.id, org_id: ORG_ID, store_id: o.st.id, customer_id: o.cust.id, order_date: isoOf(o.d), order_time: o.time + ':00', status, picked_up_date: picked != null ? isoOf(picked) : null, sales: o.sales, pieces: o.pieces, upload_id: null };
      });
      return coRows;
    } });
    const custRows = [];
    (() => {
    for (const c of customers) {
      const os = internalByCust.get(c.id) || [];
      if (!os.length) continue;
      let life = 0, s12 = 0, n12 = 0, first = Infinity, last = -Infinity;
      for (const o of os) { life += o.sales; if (o.d > ASOF - 365) { s12 += o.sales; n12++; } if (o.d < first) first = o.d; if (o.d > last) last = o.d; }
      const since = ASOF - last;
      const tier = since > 180 ? 'Lapsed' : life >= 2000 ? 'VIP' : life >= 500 ? 'Regular' : 'Casual';
      const row = {
        id: c.id, org_id: ORG_ID, store_id: c.st.id, cust_key: `${c.st.name}::${c.full}`.replace(/ /g, '_').toLowerCase().slice(0, 100),
        first_name: c.first, last_name: c.last, full_name: c.full, mobile: c.mobile, email: c.email, address1: c.address1, address2: null, town: c.town, state: 'VIC', postcode: c.postcode,
        account_ref: c.commercial ? c.accountRef : null, pos_first_order: isoOf(Math.min(c.posFirst ?? first, first)), first_order: isoOf(first), last_order: isoOf(last), order_count: os.length,
        lifetime_spend: Math.round(life * 100) / 100, spend_12m: Math.round(s12 * 100) / 100, orders_12m: n12, is_commercial: c.commercial,
        commercial_source: c.commercial ? 'pos_account' : null, xero_contact: c.commercial ? c.contact_id : null, created_at: '2026-10-02T10:00:00+10:00', updated_at: '2026-11-23T10:20:00+11:00',
        account_type: c.commercial ? 'ARPer Batch' : null, days_since: since, tier, quadrant: c.last ? quadrantOf(c.last) : 'A-F', as_of: isoOf(ASOF),
      };
      c.row = row;
      custRows.push(row);
    }
    })();
    T.v_customers = custRows;
    T.customers = custRows; // same rows: writes to customers show in v_customers

    /* ---------- order lines and the sales views ---------- */
    const wk = new Map(), mo = new Map();
    const stIdx = new Map(STORES.map((s, i) => [s, i]));
    (() => {
    for (const o of orders) {
      const wd = weekEnd(o.d), md = monthStart(o.d), we = isoOf(wd), ms = isoOf(md), si = stIdx.get(o.st);
      o.lines.forEach((l, i) => {
        const k = (si * 100000 + wd) * 32 + l.svc;
        let r = wk.get(k); if (!r) { r = { org_id: ORG_ID, store_id: o.st.id, week_end: we, service: SERVICES[l.svc].name, channel: SERVICES[l.svc].channel, section: SERVICES[l.svc].section, sales_gross: 0, discounts: 0, orders: 0, pieces: 0, source: 'services' }; wk.set(k, r); }
        r.sales_gross += l.sales; r.orders++; r.pieces += l.pieces; if (i === 0 && o.discount) r.discounts += o.discount;
        const k2 = (si * 100000 + md) * 32 + l.svc;
        let q = mo.get(k2); if (!q) { q = { org_id: ORG_ID, store_id: o.st.id, month_start: ms, service: SERVICES[l.svc].name, channel: SERVICES[l.svc].channel, sales_gross: 0, discounts: 0, orders: 0, pieces: 0 }; mo.set(k2, q); }
        q.sales_gross += l.sales; q.orders++; q.pieces += l.pieces; if (i === 0 && o.discount) q.discounts += o.discount;
      });
    }
    })();
    const r2 = x => Math.round(x * 100) / 100;
    T.v_sales_week = [...wk.values()].map(r => ({ ...r, sales_gross: r2(r.sales_gross), discounts: r2(r.discounts) })).sort((a, b) => a.week_end < b.week_end ? -1 : 1);
    T.v_sales_month = [...mo.values()].map(r => ({ ...r, sales_gross: r2(r.sales_gross), discounts: r2(r.discounts) })).sort((a, b) => a.month_start < b.month_start ? -1 : 1);

    /* ---------- Xero-side figures: retail by store, restoration billed, account invoices ---------- */
    const fin = [];
    const finRng = makeRng('xero');
    const retailWeek = new Map();
    (() => {
    for (const r of T.v_sales_week) if (r.channel === 'retail') { const k = r.store_id + '|' + r.week_end; retailWeek.set(k, (retailWeek.get(k) || 0) + r.sales_gross); }
    })();
    (() => {
    for (const st of STORES) for (let we = weekEnd(D0); we <= ASOF; we += 7) fin.push({ org_id: ORG_ID, week_end: isoOf(we), stream: 'retail:' + st.pre, source: 'xero', amount: r2((retailWeek.get(st.id + '|' + isoOf(we)) || 0) / 1.1), jobs: null, detail: null, loaded_at: '2026-11-24T06:16:00+11:00' });
    })();
    T.fin_weekly = fin;
    T.v_work_value_week = [];
    // invoices per account: weekly billers each week, monthly billers at month end (ex GST)
    const accWeekly = [];
    (() => {
    for (const c of accounts) {
      const byWeek = new Map();
      for (const o of internalByCust.get(c.id) || []) { const we = weekEnd(o.d); byWeek.set(we, (byWeek.get(we) || 0) + o.sales / 1.1); }
      const monthTot = new Map();
      for (let we = weekEnd(D0); we <= ASOF; we += 7) {
        const amt = byWeek.get(we) || 0, stream = c.acc.resto ? 'restoration' : 'commercial';
        if (!c.acc.monthly) { if (amt > 0) accWeekly.push({ contact_id: c.contact_id, week_end: we, amount: amt, stream }); continue; }
        const m = monthStart(we); monthTot.set(m, (monthTot.get(m) || 0) + amt);
        // invoiced the first week after the month ends
        const firstOfNext = monthStart(we - 7) !== m, prev = monthStart(we - 7);
        if (firstOfNext && monthTot.get(prev) > 0) accWeekly.push({ contact_id: c.contact_id, week_end: we, amount: monthTot.get(prev), stream });
      }
    }
    })();
    T.accounts = [
      ...accounts.map(c => ({ org_id: ORG_ID, contact_id: c.contact_id, name: c.acc.name, segment: c.acc.seg, owner: c.acc.resto ? 'Raj' : ['Quartz Reef Hotel', 'Myrtle Creek Aged Care', 'Ridgeline Uniform Services', 'Northgate Private Hospital - Kitchen', 'Lake Weeroona Motor Inn'].includes(c.acc.name) ? 'Karen' : c.st.key === 'main' ? 'Tash' : c.st.key === 'kf' ? 'Priya' : 'Ellie',
        watch: true, note: { 'Myrtle Creek Aged Care': 'New laundry manager took bed linen in-house from Sep. Meeting 2 Dec.', 'Rosella Ridge Function Centre': 'Called 10 Nov, no answer. Karen to drop in.', 'Golden Gully Football Netball Club': 'Season over. Jumpers back in April.', 'Ridgeline Uniform Services': 'Picked up the council parks contract in Oct.' }[c.acc.name] || null,
        updated_at: '2026-11-20T15:00:00+11:00', labour_stream: null, billed_monthly: !!c.acc.monthly })),
    ];
    const golden = T.accounts.find(a => a.name === 'Golden Gully Football Netball Club'); if (golden) golden.watch = false;

    /* ---------- labour: shifts from Employment Hero timesheets, salaried staff spread over weekdays ---------- */
    const lab = makeRng('labour');
    const LOCS = [
      [100, 'Plant', null, null, true], [101, 'Plant / Shirts', 'shirts', null], [102, 'Plant / Dry cleaning', 'dc_production', null], [103, 'Plant / Pressing and finishing', 'pressing', null],
      [104, 'Plant / Wash & fold', 'wash_fold', null], [105, 'Plant / Assembly and despatch', 'plant_shared', null], [106, 'Plant / Delivery', 'delivery', null],
      [108, 'Office', 'admin', null], [111, 'Main Street / Counter', 'store_service', 'main'], [112, 'Main Street / Alterations', 'alterations', 'main'], [121, 'Kangaroo Flat / Counter', 'store_service', 'kf'], [131, 'Strathdale / Counter', 'store_service', 'strath']];
    T.labour_locations = LOCS.map(([id, name, sec, st, gen]) => ({ org_id: ORG_ID, eh_location_id: id, name, section: sec, store_id: st ? STORE_BY_KEY[st].id : null, generic: !!gen, signed_off: id !== 105 }));
    const locName = Object.fromEntries(LOCS.map(l => [l[0], l[1]]));
    // weekly plant work index (to flex part-time hours with the work coming in)
    const plantWk = new Map();
    (() => {
    for (const r of T.v_sales_week) if (r.section !== 'alterations' && r.section !== 'none') plantWk.set(r.week_end, (plantWk.get(r.week_end) || 0) + r.sales_gross);
    })();
    const labWeeks = []; for (let we = weekEnd(LB0); we <= ASOF; we += 7) labWeeks.push(we);
    const avgPlant = labWeeks.reduce((a, w) => a + (plantWk.get(isoOf(w)) || 0), 0) / labWeeks.length;
    const leave = new Map(); // emp -> Set of week_ends on leave
    (() => {
    for (const s of STAFF) if (!s.nc && !s.casual && !s.store) { const set = new Set(); const n = s.pat.reduce((a, b) => a + b, 0) > 25 ? 2 : 1; for (let i = 0; i < n; i++) { let w; do { w = lab.pick(labWeeks); } while (season(w) > 1.15 || w > ASOF - 14); set.add(w); if (n === 2 && i === 0) set.add(w + 7); } leave.set(s.id, set); }
    })();
    const shifts = [], nonclock = [];
    let tsid = 880000;
    (() => {
    for (const we of labWeeks) {
      const idx = (plantWk.get(isoOf(we)) || avgPlant) / avgPlant;
      const estimated = we === ASOF;
      for (const s of STAFF) {
        if (s.from && we < s.from) continue;
        const st = s.store ? STORE_BY_KEY[s.store] : null;
        if (s.nc) {
          for (let k = 0; k < 5; k++) { const d = we - 6 + k; if (CLOSED.has(d)) continue; nonclock.push({ org_id: ORG_ID, eh_employee_id: s.id, employee: s.name, work_date: isoOf(d), section: s.sec, store_id: st ? st.id : null, cost: r2(s.salary_pw / 5), hours: 7.6, estimated }); }
          continue;
        }
        if (leave.get(s.id)?.has(we)) continue;
        const plant = !st;
        const flex = plant ? 1 + (s.change ? .55 : .25) * (idx - 1) : 1;
        const change = we - 6 >= ROSTER_CHANGE ? (s.change || 1) : plant ? 1.04 : 1;
        for (let k = 0; k < 6; k++) {
          const d = we - 6 + k; if (CLOSED.has(d)) continue;
          let h = s.pat[k] * flex * change * (s.sec === 'store_service' ? 1.2 : 1); if (h <= 0) continue;
          if (s.casual && lab() < .12) continue;
          h = Math.max(2, Math.round((h + lab.normal() * .35) * 4) / 4);
          let flag = null, cost = r2(h * s.cph);
          if (s.id === 4111 && (d === dn('2026-11-17') || d === dn('2026-08-11'))) { h = d === dn('2026-11-17') ? 15.25 : 16.5; flag = 'shift over 14 hours'; cost = 0; }
          const [sh, sm] = s.start, startMin = sh * 60 + sm + lab.int(-1, 2) * 15, endMin = startMin + Math.round(h * 60) + (h >= 5 ? 30 : 0);
          const clocked = s.generic && lab() < s.generic ? 100 : s.loc;
          const hm = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
          shifts.push({ org_id: ORG_ID, eh_timesheet_id: tsid++, eh_employee_id: s.id, employee: s.name, work_date: isoOf(d), hours: h, flag, eff_location_id: s.loc, eff_location: locName[s.loc], section: s.sec, store_id: st ? st.id : null, no_home: false, cost_per_hour: s.cph, estimated, cost, overridden: false, clocked_location_id: clocked,
            start_at: `${isoOf(d)}T${hm(startMin)}:00+11:00`, end_at: `${isoOf(d)}T${hm(endMin)}:00+11:00`, staff_override: false });
        }
      }
    }
    })();
    T.v_labour_shift = shifts;
    T.v_labour_nonclock = nonclock;
    const lw = new Map();
    const addLw = (r, sal) => { const we = isoOf(weekEnd(dn(r.work_date))), k = `${we}|${r.section}|${r.store_id}`; let x = lw.get(k); if (!x) { x = { org_id: ORG_ID, week_end: we, section: r.section, store_id: r.store_id, hours: 0, cost: 0, salaried_cost: 0, estimated: false, days: 0, _d: new Set() }; lw.set(k, x); } x.hours += +r.hours; x.cost += +(r.cost || 0); if (sal) x.salaried_cost += +r.cost; x.estimated ||= r.estimated; x._d.add(r.work_date); };
    shifts.forEach(r => addLw(r, false)); nonclock.forEach(r => addLw(r, true));
    T.v_labour_week = [...lw.values()].map(({ _d, ...x }) => ({ ...x, hours: r2(x.hours), cost: r2(x.cost), salaried_cost: r2(x.salaried_cost), days: _d.size })).sort((a, b) => a.week_end < b.week_end ? -1 : 1);
    T.labour_staff = STAFF.map(s => ({ org_id: ORG_ID, eh_employee_id: s.id, name: s.name, start_date: s.from ? isoOf(s.from) : '2019-02-04', end_date: null, home_location_id: s.nc ? null : s.loc, home_source: s.generic ? 'auto' : 'manual', non_clocking: !!s.nc, non_clock_location_id: s.nc ? s.loc : null, override_location_id: null, override_all: false, role_note: s.role || null, counter_hours_per_day: null }));
    // cost and paid hours a week over the last 9 weeks of pay runs
    const c9 = ASOF - 63;
    T.v_staff_cost = STAFF.map(s => {
      const rows = [...shifts.filter(x => x.eh_employee_id === s.id && dn(x.work_date) > c9), ...nonclock.filter(x => x.eh_employee_id === s.id && dn(x.work_date) > c9)];
      return { org_id: ORG_ID, eh_employee_id: s.id, cost_pw: r2(rows.reduce((a, x) => a + (x.flag ? x.hours * s.cph : +x.cost), 0) / 9 * (s.nc ? 1 : 1.07)), hours_pw: r2(rows.reduce((a, x) => a + +x.hours, 0) / 9 * (s.nc ? 1 : 1.07)), to_date: isoOf(ASOF) };
    });
    // store rosters (Employment Hero): this week and next for the shopfronts
    const roster = []; let rid = 55000;
    (() => {
    for (const s of STAFF.filter(x => x.store && !x.nc)) {
      for (const r of shifts.filter(x => x.eh_employee_id === s.id)) roster.push({ org_id: ORG_ID, eh_shift_id: rid++, eh_employee_id: s.id, work_date: r.work_date, start_at: r.start_at, end_at: r.end_at, hours: Math.round(s.pat[(dow(dn(r.work_date)) + 6) % 7] * 1.2 * 2) / 2 || r.hours, eh_location_id: s.loc, published: true });
      for (let d = ASOF + 1; d <= ASOF + 14; d++) {
        if (isClosed(d) || (s.store === 'strath' && d > ASOF + 7)) continue;
        const h = Math.round(s.pat[(dow(d) + 6) % 7] * 1.2 * 2) / 2; if (!h) continue;
        roster.push({ org_id: ORG_ID, eh_shift_id: rid++, eh_employee_id: s.id, work_date: isoOf(d), start_at: stamp(d, s.start[0], s.start[1]), end_at: stamp(d, s.start[0] + Math.floor(h), Math.round((h % 1) * 60)), hours: h + (s.store === 'kf' && d > ASOF + 7 ? .5 : 0), eh_location_id: s.loc, published: d <= ASOF + 7 });
      }
    }
    })();
    // salaried counter staff are on the store roster too (weekdays)
    for (const s of STAFF.filter(x => x.store && x.nc)) for (let d = weekEnd(LB0) - 6; d <= ASOF + 14; d++) {
      if (isClosed(d) || dow(d) === 6) continue;
      roster.push({ org_id: ORG_ID, eh_shift_id: rid++, eh_employee_id: s.id, work_date: isoOf(d), start_at: stamp(d, 8, 0), end_at: stamp(d, 16, 6), hours: 7.6, eh_location_id: s.loc, published: d <= ASOF + 7 });
    }
    T.labour_roster = roster;
    T.labour_shift_overrides = [];
    T.roster_targets = [['pph_normal_shirts', 33], ['pph_target_shirts', 37], ['pph_normal_dry_cleaning', 7.6], ['pph_target_dry_cleaning', 8.6], ['pph_normal_wash_fold', 58], ['pph_target_wash_fold', 66], ['store_wage_pct', 25], ['plant_wage_pct', 32]]
      .map(([key, value]) => ({ org_id: ORG_ID, key, value, note: null, updated_at: '2026-11-12T10:00:00+11:00' }));

    // plant roster (Employment Hero): this week published, next week still unpublished drafts
    (() => {
    for (const s of STAFF.filter(x => !x.store && !x.nc)) {
      for (let d = ASOF + 1; d <= ASOF + 14; d++) {
        if (isClosed(d)) continue;
        const h = Math.round(s.pat[(dow(d) + 6) % 7] * (s.change || 1) * 4) / 4; if (!h || (s.casual && d % 3 === 0)) continue;
        const paid = h, span = h + (h >= 5 ? .5 : 0);
        const st0 = s.start[0] * 60 + s.start[1], en = st0 + Math.round(span * 60);
        roster.push({ org_id: ORG_ID, eh_shift_id: rid++, eh_employee_id: s.id, work_date: isoOf(d), start_at: stamp(d, s.start[0], s.start[1]), end_at: stamp(d, Math.floor(en / 60), en % 60), hours: paid, eh_location_id: s.loc, published: d <= ASOF + 7 });
      }
    }
    })();
    // salaried plant staff are on the plant roster too (weekdays)
    for (const s of STAFF.filter(x => !x.store && x.nc)) for (let d = ASOF + 1; d <= ASOF + 14; d++) {
      if (isClosed(d) || dow(d) === 6) continue;
      roster.push({ org_id: ORG_ID, eh_shift_id: rid++, eh_employee_id: s.id, work_date: isoOf(d), start_at: stamp(d, 7, 0), end_at: stamp(d, 15, 6), hours: 7.6, eh_location_id: s.loc, published: d <= ASOF + 7 });
    }
    // cost per hour from the latest pay run (wages + super); salaried staff at salary / 38
    T.labour_rates = STAFF.map(s => ({ org_id: ORG_ID, eh_employee_id: s.id, cost_per_hour: s.nc ? r2(s.salary_pw / 38) : s.cph, period_end: isoOf(ASOF - 7) }));
    // raw timesheets, as the roster builder reads them ("fill from hours worked")
    T.labour_shifts = shifts.filter(r => !r.flag).map(r => ({ org_id: ORG_ID, eh_timesheet_id: r.eh_timesheet_id, eh_employee_id: r.eh_employee_id, work_date: r.work_date, start_at: r.start_at, end_at: r.end_at, hours: r.hours, break_hours: r.hours >= 5 ? .5 : 0, eh_location_id: r.clocked_location_id }));
    // Employment Hero link: key stored, sending off until the owner turns it on
    T.eh_link = [{ org_id: ORG_ID, write_enabled: false, updated_at: '2026-11-20T10:00:00+11:00' }];
    // roster builder: Strathdale's week of 30 Nov saved in Hangr, not sent yet
    T.roster_drafts = [];
    (() => {
    const wk = ASOF + 8, strath = STORE_BY_KEY.strath;
    const plan = { 4120: [[0, '08:30', '14:30'], [1, '08:30', '14:30'], [2, '08:30', '14:30'], [3, '08:30', '14:30'], [4, '08:30', '14:30']], 4121: [[4, '14:00', '17:30'], [5, '09:00', '14:00']] };
    for (const [emp, days] of Object.entries(plan)) for (const [k, s, e] of days) {
      const d = isoOf(wk + k);
      T.roster_drafts.push({ id: uid.uuid(), org_id: ORG_ID, week_start: isoOf(wk), scope: strath.code, eh_employee_id: +emp, eh_location_id: 131, work_date: d, start_at: `${d}T${s}:00`, end_at: `${d}T${e}:00`, break_min: (+e.slice(0, 2) - +s.slice(0, 2)) > 5 ? 30 : 0, status: 'draft', eh_shift_id: null, error: null, created_at: '2026-11-23T15:10:00+11:00' });
    }
    })();

    /* ---------- training guides (made up, no screenshots) ---------- */
    const G = (slug, title, summary, area, audience, minutes, sort, sections, intro) => ({ id: uid.uuid(), org_id: ORG_ID, slug, title, summary, area, audience, minutes, author: 'Tash Nguyen', status: 'live', sort, updated_at: '2026-11-18T10:00:00+11:00', body: { intro: intro || summary, sections } });
    T.training_guides = [
      G('taking-an-order', 'Taking an order at the counter', 'From hello to ticket: checking each garment, pricing it in the POS, and telling the customer when it will be ready.', 'Counter', ['Counter'], 6, 10, [
        { id: 'greet', title: 'Greet and find the customer', who: 'Counter', blocks: [
          { t: 'p', x: 'Say hello before you touch the keyboard. Ask for their mobile number and look them up in the POS. If they are new, add them with first name, surname and mobile; the mobile is how we text them when it is ready.' },
          { t: 'note', kind: 'tip', x: 'Ask new customers how they heard about us and pick it in the **Source** box. It tells Karen which marketing is working.' }] },
        { id: 'check', title: 'Check every garment', who: 'Counter', blocks: [
          { t: 'steps', items: ['Empty every pocket, in front of the customer.', 'Look for stains, missing buttons, tears and loose hems. Point them out and note them on the ticket.', 'Check the care label. If it says do not dry clean, ask Tash before you take it.', 'Ask whether there is anything special: a stain they know about, a crease they want, a date they need it by.'] },
          { t: 'note', kind: 'warn', x: 'Beading, sequins and leather trims go to the plant with a **Handle with care** tag. Write what the trim is on the tag.' }] },
        { id: 'price', title: 'Price it and give the ready date', who: 'Counter', blocks: [
          { t: 'table', head: ['Item', 'Ready'], rows: [['Shirts on hangers', 'Next day after 3pm'], ['Suits, dresses, coats', 'Two working days'], ['Doonas and blankets', 'Three working days'], ['Repairs and alterations', 'Rosa quotes a date']] },
          { t: 'p', x: 'Read the total back to them, ask if they want to pay now or on pick-up, and hand over the ticket. Tell them we will text when it is ready.' }] },
        { id: 'end', title: 'Before they leave', who: 'Counter', blocks: [
          { t: 'list', items: ['Tag every garment with the ticket number.', 'Bag the order and put it in the plant tub for today.', 'If they used a discount, check it is the right one for the offer.'] }] },
      ]),
      G('end-of-day', 'Closing the counter', 'Counting the till, sending the day\'s work to the plant and locking up.', 'Counter', ['Counter'], 4, 20, [
        { id: 'till', title: 'Count the till', blocks: [
          { t: 'steps', items: ['Print the end-of-day report from the POS.', 'Count cash and EFTPOS and write both on the report.', 'If you are out by more than $5, tell Tash the same day.'] }] },
        { id: 'plant', title: 'Work for the plant', blocks: [
          { t: 'p', x: 'Every tub goes on the van with the day\'s tickets on top. Check the van sheet matches the number of tubs.' }] },
        { id: 'lock', title: 'Lock up', blocks: [
          { t: 'list', items: ['Lights off, heater off, back door locked.', 'Alarm on and the shop phone diverted to the plant.'] }] },
      ]),
      G('van-run', 'The daily van run', 'Collecting from the shops and commercial customers, and getting signatures on delivery.', 'Drivers', ['Drivers'], 5, 30, [
        { id: 'start', title: 'Before you leave the plant', who: 'Drivers', blocks: [
          { t: 'steps', items: ['Pick up the run sheet and check the stops against the van.', 'Load returns in stop order, last stop first.', 'Check fuel and tyres every Monday.'] }] },
        { id: 'stops', title: 'At each stop', who: 'Drivers', blocks: [
          { t: 'p', x: 'Count the bags in and out with the customer. Get a name and signature on the sheet for every commercial delivery.' },
          { t: 'note', kind: 'stop', x: 'Never leave linen outside a locked door unless the customer has said so in writing.' }] },
      ]),
    ];
    T.training_reads = [
      { guide_id: T.training_guides[0].id, user_id: 'u2', email: 'priya@example.com.au', read_at: '2026-11-19T09:20:00+11:00' },
      { guide_id: T.training_guides[0].id, user_id: 'u3', email: 'ellie@example.com.au', read_at: '2026-11-20T08:45:00+11:00' },
      { guide_id: T.training_guides[1].id, user_id: 'u2', email: 'priya@example.com.au', read_at: '2026-11-19T09:31:00+11:00' },
    ];

    /* ---------- org chart and role cards ---------- */
    const P = (code, title, area, section, store, reports, fte, award, purpose, resp, std, kpis, status, sort) => ({ id: uid.uuid(), org_id: ORG_ID, code, title, area, section, store_id: store ? STORE_BY_KEY[store].id : null, _rep: reports, fte, award, purpose, responsibilities: resp, standards: std, kpis, source: 'Position descriptions, Oct 2026; FTE from Employment Hero paid hours', status, sort, updated_at: '2026-11-12T10:00:00+11:00', updated_by: USER_ID, plan_fte: null, plan_rate: null, plan_note: null });
    const AWARD = 'Dry Cleaning and Laundry Industry Award';
    const POS = [
      P('gm', 'General Manager / Owner', 'management', null, null, null, 1, null, 'Runs the business: sets the direction, owns the numbers and looks after the people who look after the customers.', ['Sales, margin, cash flow and labour cost across all three stores and the plant', 'Commercial accounts: pricing, renewals and new business', 'Hiring, rosters sign-off and the award', 'Marketing calendar approval'], ['Group sales ahead of last year', 'Wage % on target', 'No account lost without a conversation first'], [{ label: 'Retail sales vs last year, 12 weeks', target: 'ahead', metric: 'yoy:retail' }, { label: 'Commercial vs last year, 12 weeks', target: 'ahead', metric: 'yoy:commercial' }, { label: 'Plant wage %', target: '32% or under', metric: 'plant' }], 'approved', 1),
      P('prod_mgr', 'Production Manager', 'plant', 'plant_shared', null, 'gm', 1, AWARD + ', Level 6', 'Gets every order cleaned, finished and back to the stores on time, at the pace the work needs.', ['Daily plan for shirts, dry cleaning, pressing and wash & fold', 'Plant roster against the forecast pieces', 'Quality checks and re-dos', 'Machine maintenance, chemicals and safety', 'Restoration jobs with the insurance builders'], ['Next-day work ready by 3pm', 'Re-dos under 1% of pieces', 'Roster matches the forecast within 5%'], [{ label: 'Plant wage %', target: '32% or under', metric: 'plant' }, { label: 'Shirts, pieces an hour', target: '33+', metric: 'stream:shirts' }, { label: 'Dry cleaning, pieces an hour', target: '7.6+', metric: 'stream:dry_cleaning' }, { label: 'Re-dos', target: 'under 1%' }], 'approved', 10),
      P('team_lead', 'Plant Team Leader', 'plant', 'pressing', null, 'prod_mgr', 1, AWARD + ', Level 4', 'Leads the finishing line on the floor so the Production Manager can plan ahead.', ['Runs the pressing and finishing line', 'Trains new starters on the presses', 'Final quality check before assembly'], ['Every garment checked before bagging', 'New starters signed off within four weeks'], [{ label: 'Dry cleaning, pieces an hour', target: '7.6+', metric: 'stream:dry_cleaning' }], 'draft', 11),
      P('shirt_op', 'Shirt Unit Operator', 'plant', 'shirts', null, 'prod_mgr', 1.3, AWARD + ', Level 2', 'Presses and finishes every shirt to a standard customers notice.', ['Shirt unit and cabinet press', 'Collars, cuffs and touch-ups by hand', 'Commercial uniform shirts'], ['33 or more shirts an hour, steady', 'No shine, no creased collars'], [{ label: 'Shirts, pieces an hour', target: '33+', metric: 'stream:shirts' }], 'approved', 12),
      P('dc_op', 'Dry Cleaning Machine Operator and Spotter', 'plant', 'dc_production', null, 'prod_mgr', 1, AWARD + ', Level 3', 'Cleans every garment safely and gets stains out before they set.', ['Dry cleaning machine loads and solvent care', 'Pre-spotting and post-spotting', 'Wet cleaning of delicates', 'Machine logs and filter changes'], ['Machine running from 7am', 'Stains noted on the ticket when they won\'t move'], [{ label: 'Dry cleaning, pieces an hour', target: '7.6+', metric: 'stream:dry_cleaning' }], 'approved', 13),
      P('presser', 'Presser / Finisher', 'plant', 'pressing', null, 'prod_mgr', 1.6, AWARD + ', Level 2', 'Finishes suits, dresses and trousers so they leave looking new.', ['Steam press, form finisher and hand finishing', 'Trousers, jackets, dresses and formal wear', 'Bagging and tagging for assembly'], ['Sharp creases, no double lines', 'Formal and wedding wear done by hand'], [{ label: 'Dry cleaning, pieces an hour', target: '7.6+', metric: 'stream:dry_cleaning' }], 'draft', 14),
      P('wf_att', 'Laundry and Wash & Fold Attendant', 'plant', 'wash_fold', null, 'prod_mgr', 1.2, AWARD + ', Level 2', 'Washes, dries and folds the commercial linen and the retail wash & fold.', ['Washer-extractors and dryers for linen and uniforms', 'Folding, counting and packing by account', 'Doonas and blankets'], ['Linen counts match the docket', 'Hotels and aged care back within 48 hours'], [{ label: 'Wash & fold, pieces an hour', target: '58+', metric: 'stream:wash_fold' }], 'approved', 15),
      P('driver', 'Delivery Driver', 'delivery', 'delivery', null, 'prod_mgr', .6, AWARD + ', Level 2', 'Collects and delivers for the commercial accounts and moves work between the stores and the plant.', ['Morning store run: Kangaroo Flat and Strathdale to the plant', 'Commercial pick-ups and deliveries', 'Van checks and logbook'], ['Stores have yesterday\'s work by 9am', 'No missed account pick-ups'], [{ label: 'Commercial vs last year, 12 weeks', target: 'ahead', metric: 'yoy:commercial' }], 'approved', 16),
      P('office', 'Office and Accounts Administrator', 'office', 'admin', null, 'gm', .4, 'Clerks Award, Level 2', 'Keeps the money side tidy: invoices out, bills paid, payroll ready.', ['Weekly account invoices and statements', 'Bills and supplier payments for approval', 'Payroll data checked before the pay run', 'Uploads the POS reports every Monday'], ['Invoices out by Tuesday', 'Debtors over 60 days under 5%'], [{ label: 'Debtors over 60 days', target: 'under 5%' }], 'approved', 20),
      P('retail_mgr', 'Retail Manager', 'stores', 'store_service', 'main', 'gm', 1, AWARD + ', Level 5', 'Leads the three counters so every customer gets the same welcome and every order is right.', ['Counter rosters for the three stores', 'Training on the POS, pricing and discounts', 'Complaints and re-dos', 'Store presentation and stock'], ['Wage % at 25% or under at each store', 'Discounts used as the rules say', 'Google reviews answered the same day'], [{ label: 'Retail sales vs last year, 12 weeks', target: 'ahead', metric: 'yoy:retail' }, { label: 'Main Street counter wage %', target: '25% or under', metric: 'store:main_st' }], 'approved', 30),
      P('seam', 'Seamstress / Alterations', 'stores', 'alterations', 'main', 'retail_mgr', .6, AWARD + ', Level 3', 'Does the group\'s repairs and alterations from the Main Street workroom.', ['Hems, zips, take-ins and repairs', 'Fittings by appointment', 'Pricing repairs at the counter when asked'], ['Repairs ready in 5 working days', 'Fittings on time'], [{ label: 'Repairs wage %', target: 'under 35%' }], 'approved', 31),
      P('csa_main', 'Customer Service, Main Street', 'stores', 'store_service', 'main', 'retail_mgr', .8, AWARD + ', Level 1', 'Serves customers at Main Street: takes work in, checks it out and gets it back to them.', ['Drop-off: inspect, tag and price every item', 'Collections and payments', 'Phone and email enquiries'], ['Every stain and button noted at drop-off', 'Customer contact details checked'], [{ label: 'Main Street counter wage %', target: '25% or under', metric: 'store:main_st' }, { label: 'Main Street retail vs last year', target: 'ahead', metric: 'yoy:retail:MST' }], 'approved', 32),
      P('csa_kf', 'Customer Service, Kangaroo Flat', 'stores', 'store_service', 'kf', 'retail_mgr', 1.1, AWARD + ', Level 1', 'Runs the Kangaroo Flat counter.', ['Drop-off, collections and payments', 'Opening and closing', 'Work to and from the van'], ['Store opens on time every day', 'Discounts only as the rules allow'], [{ label: 'Kangaroo Flat counter wage %', target: '27% or under', metric: 'store:kangaroo_flat' }, { label: 'Kangaroo Flat retail vs last year', target: 'ahead', metric: 'yoy:retail:KFL' }], 'draft', 33),
      P('csa_strath', 'Customer Service, Strathdale', 'stores', 'store_service', 'strath', 'retail_mgr', 1, AWARD + ', Level 1', 'Runs the Strathdale counter.', ['Drop-off, collections and payments', 'Opening and closing', 'Work to and from the van'], ['Store opens on time every day', 'Every customer asked for a mobile'], [{ label: 'Strathdale counter wage %', target: '28% or under', metric: 'store:strathdale' }, { label: 'Strathdale retail vs last year', target: 'ahead', metric: 'yoy:retail:STD' }], 'draft', 34),
    ];
    const byCode = Object.fromEntries(POS.map(p => [p.code, p]));
    (() => {
    for (const p of POS) { p.reports_to = p._rep ? byCode[p._rep].id : null; delete p._rep; }
    })();
    T.positions = POS;
    const H = (code, emp, share = 1, ext) => ({ org_id: ORG_ID, position_id: byCode[code].id, eh_employee_id: emp, share, note: null, id: uid.uuid(), ext_name: ext?.name || null, ext_cost_pw: ext?.cost ?? null, ext_hours_pw: ext?.hours ?? null });
    T.position_holders = [H('gm', null, 1, { name: 'Karen White', cost: null, hours: null }), H('prod_mgr', 4101), H('shirt_op', 4102), H('shirt_op', 4103), H('dc_op', 4104), H('presser', 4105), H('presser', 4106), H('presser', 4107), H('wf_att', 4108), H('wf_att', 4109),
      H('driver', 4111), H('office', 4113), H('retail_mgr', 4115), H('seam', 4114), H('csa_main', 4116), H('csa_main', 4117), H('csa_kf', 4118), H('csa_kf', 4119), H('csa_strath', 4120), H('csa_strath', 4121)];

    /* ---------- Hangr Marketing, client side (made up, 11 Dec 2026) ----------
       Main St is a Hangr Marketing client, so Karen sees the client pages: things to approve,
       the monthly report and SEO score, photos and news sent, blog ideas, website enquiries. */
    const HMB = uid.uuid();
    T.mkt_brands = [{ id: HMB, org_id: ORG_ID, name: 'Main St Dry Cleaners', active: true }];
    T.mkt_settings = [{ org_id: ORG_ID, standing_approval: false, updated_at: '2026-11-02T10:00:00+11:00' }];
    const MI = (kind, title, status, due, body, channels, note) => ({ id: uid.uuid(), org_id: ORG_ID, kind, title, status, due_at: due, body, channels: channels || [], media: [], client_note: note || null, created_at: '2026-11-20T10:00:00+11:00', updated_at: '2026-11-20T10:00:00+11:00' });
    T.mkt_items = [
      MI('post', 'Formal season: get the suit ready before the night', 'awaiting', '2026-12-01T17:30:00+11:00', 'Year 12 formals are coming up fast. Drop the suit or dress in by Thursday and it\'s back pressed and ready on Monday. Main Street, Kangaroo Flat and Strathdale.', ['Facebook', 'Instagram']),
      MI('post', 'Meet Rosa, who does every repair in the group', 'awaiting', '2026-12-03T12:00:00+11:00', 'Rosa has taken up more hems in Bendigo than anyone we know. Zips, take-ins, a button that went missing at the footy: bring it to any of our stores and it comes back to her workroom at Main Street.', ['Facebook', 'Instagram', 'Google']),
      MI('blog', 'How to look after your wedding dress after the big day', 'awaiting', '2026-12-05T09:00:00+11:00', 'Most stains on a wedding dress don\'t show for weeks. Sugar from champagne and cake dries clear, then turns brown. Here\'s what to do in the first fortnight, and what to leave to us.\n\nSEO check 9/10 · Sameness: clear · No prices', ['Website']),
      MI('email', 'December news: Christmas hours and doona season', 'awaiting', '2026-12-08T10:00:00+11:00', 'Subject: Christmas hours, and room in the cupboard for the doonas\n\nOur Christmas trading hours for all three stores, and a reminder that winter doonas and blankets are best cleaned before they go away.', ['Email, 412 customers']),
      MI('sms', 'Doonas before summer (Kangaroo Flat)', 'changes', '2026-12-02T10:00:00+11:00', 'Hi {first}, Karen from Main St Dry Cleaners here. Doonas and blankets are 40% off at Kangaroo Flat until 14 Dec. Reply STOP to opt out.', ['Text, 640 customers'], 'Can we say until 20 Dec instead?'),
      MI('signage', 'Christmas trading hours poster (A4, all stores)', 'approved', '2026-12-10T08:00:00+11:00', 'Printed and on the counter at all three stores from 10 Dec.', ['Print']),
      MI('post', 'Google review thank-you: Strathdale', 'done', '2026-11-18T12:00:00+11:00', null, ['Facebook', 'Google']),
      MI('post', 'Spring wardrobe changeover', 'done', '2026-11-11T17:30:00+11:00', null, ['Facebook', 'Instagram']),
      MI('sms', 'Main Street 20% off (November offer)', 'done', '2026-11-16T10:00:00+11:00', null, ['Text']),
      MI('blog', 'Doona cleaning in Bendigo: wash it or bring it in?', 'done', '2026-11-06T09:00:00+11:00', null, ['Website']),
    ];
    T.mkt_sites = [{ id: uid.uuid(), org_id: ORG_ID, url: 'https://www.example.com.au/', label: 'Main St Dry Cleaners website', active: true }];
    T.mkt_seo_audits = [['2026-06-02', 61, 'Needs work'], ['2026-07-01', 64, 'Needs work'], ['2026-08-03', 68, 'Fair'], ['2026-09-01', 71, 'Fair'], ['2026-10-01', 74, 'Good'], ['2026-11-02', 78, 'Good']].map(([d, score, grade]) => ({ id: uid.uuid(), org_id: ORG_ID, site_id: T.mkt_sites[0].id, run_at: `${d}T08:00:00+10:00`, score, grade, categories: {}, source: 'hosted' }));
    T.mkt_reports = [{ id: uid.uuid(), org_id: ORG_ID, month: '2026-10-01', title: 'October 2026', published_at: '2026-11-03T09:00:00+11:00', sent_at: '2026-11-03T09:00:00+11:00',
      html: `<div style="font-family:Georgia,serif;max-width:680px;margin:24px auto;color:#16202E"><h1 style="margin:0 0 4px">Main St Dry Cleaners</h1><p style="color:#B0894F;margin:0 0 22px;font-family:sans-serif;letter-spacing:.1em;text-transform:uppercase;font-size:12px">Marketing report · October 2026</p>
        <table style="width:100%;border-collapse:collapse;font-family:sans-serif;font-size:15px"><tr><td style="padding:8px 0">Texts sent</td><td style="text-align:right"><b>1,184</b></td></tr><tr><td style="padding:8px 0">Customers who came back within 14 days</td><td style="text-align:right"><b>212</b> (17.9%)</td></tr><tr><td style="padding:8px 0">Same customers held back, no text</td><td style="text-align:right">11.2%</td></tr><tr><td style="padding:8px 0">Extra sales the texts caused</td><td style="text-align:right"><b>$3,940</b></td></tr><tr><td style="padding:8px 0">Cost of the texts</td><td style="text-align:right">$266</td></tr><tr><td style="padding:8px 0">Social posts</td><td style="text-align:right">12</td></tr><tr><td style="padding:8px 0">Website score</td><td style="text-align:right">74/100, up 3</td></tr><tr><td style="padding:8px 0">New Google reviews</td><td style="text-align:right">9 (average 4.8)</td></tr></table>
        <h3 style="margin-top:24px">From Hangr</h3><p style="font-family:sans-serif;font-size:15px;line-height:1.6">The Main Street 20% offer did best: one in five people who got it came in. Strathdale's lapsing texts were the weakest, so November's go out on a Thursday instead of a Monday. Next month: Christmas hours, doonas, and two blog posts for Golden Square and Kangaroo Flat.</p></div>` }];
    T.mkt_dropbox = [
      { id: uid.uuid(), org_id: ORG_ID, created_at: '2026-11-19T14:12:00+11:00', created_by_email: 'karen@example.com.au', note: 'New steam tunnel went in at the plant this week. Shirts are coming out better than ever. Photos of the team with it attached.', files: [], status: 'used', used_note: 'In the 26 Nov post and the December email.' },
      { id: uid.uuid(), org_id: ORG_ID, created_at: '2026-11-22T09:40:00+11:00', created_by_email: 'tash@example.com.au', note: 'We\'re cleaning the Golden Square Juniors netball bibs for free this season.', files: [], status: 'new', used_note: null },
    ];
    T.mkt_blog_ideas = [
      { id: uid.uuid(), org_id: ORG_ID, brand_id: HMB, source: 'client', kind: 'suburb', idea: 'We want more work from Golden Square and Kennington.', status: 'used', hangr_note: null, created_at: '2026-11-12T10:00:00+11:00', created_by_email: 'karen@example.com.au' },
      { id: uid.uuid(), org_id: ORG_ID, brand_id: HMB, source: 'client', kind: 'question', idea: 'People keep asking if we can clean leather jackets.', status: 'new', hangr_note: null, created_at: '2026-11-21T15:30:00+11:00', created_by_email: 'priya@example.com.au' },
    ];
    T.mkt_enquiries = [
      { id: uid.uuid(), org_id: ORG_ID, created_at: '2026-11-23T19:02:00+11:00', name: 'Lauren M.', phone: '0491 570 156', email: 'lauren@example.com', message: 'Do you clean bridesmaid dresses? We have five for a wedding on 12 December.', status: 'new' },
      { id: uid.uuid(), org_id: ORG_ID, created_at: '2026-11-20T11:15:00+11:00', name: 'Dean P.', phone: '0491 570 159', email: null, message: 'Can you pick up tablecloths from our cafe in Kangaroo Flat each week?', status: 'done' },
    ];

    // screens added 11 Dec 2026 with nothing in them yet in the demo (account CRM, customer email, Ask Hangr, People)
    for (const t of ['account_links', 'crm_problems', 'crm_followups', 'crm_notes', 'crm_contacts', 'crm_terms', 'email_settings', 'email_campaigns', 'email_contacts', 'email_suppression', 'ask_log', 'v_people']) T[t] = T[t] || [];

    /* ---------- marketing tables ---------- */
    T.sms_settings = [{ org_id: ORG_ID, sender_id: '', from_number: '+61491570006', cost_per_sms: .075, footer: FOOT, quiet_start: '09:00:00', quiet_end: '19:00:00', days_off: ['sun'], mode: 'live', test_mobile: '0491570110', marketing_cap_per_month: 2, flow_pause_days: 14, control_pct: 10, updated_at: '2026-11-12T10:00:00+11:00',
      low_spender_cutoff: 30, low_spender_body: LOW_BODY, referral_credit: 20, service_repeat_days: 350, attribution_days: { offer: 14, winback: 21, lapsing: 21, welcome: 28, uncollected: 7 }, offer_wave_days: 1, header: HEAD, marketing_min_visits: 3, marketing_new_days: 120 }];
    T.offer_library = OFFERS.map(o => ({ org_id: ORG_ID, slot: o.slot, name: o.name, variants: Object.fromEntries(Object.entries(o.v).map(([k, b]) => [k, { body: b }])), note: o.group ? `POS discount: ${o.pos}` : `POS discount: ${o.pos}`, updated_at: '2026-11-12T10:00:00+11:00', service_group: o.group, variants_b: o.b ? Object.fromEntries(Object.entries(o.b).map(([k, b]) => [k, { body: b }])) : null, ab_label: o.ab || null }));
    T.offer_cycles = CYCLES;
    T.campaigns = campaigns;
    T.sms_templates = Object.entries(T_BODY).map(([key, body]) => ({ org_id: ORG_ID, key, category: { welcome_1: 'welcome', welcome_2: 'welcome', lapsing: 'lapsing', winback: 'winback', uncollected: 'service', review_request: 'review', draw_winner: 'loyalty', free_order: 'loyalty', referral_invite: 'referral' }[key], name: { welcome_1: 'Welcome (after first visit)', welcome_2: 'Welcome tip (second text)', lapsing: 'Lapsing nudge', winback: 'Win-back 25%', uncollected: 'Uncollected work', review_request: 'Google review ask', draw_winner: '$200 draw winner', free_order: 'Top 10% free order', referral_invite: 'Referral invite' }[key], body, active: true, updated_at: '2026-11-05T10:00:00+11:00' }));
    // opt-outs and do-not-contact
    const supRng = makeRng('optouts');
    T.sms_suppression = [['0491572549', 'Replied STOP'], ['0491575254', 'Replied STOP'], ['0491578957', 'Asked at the counter'], ['0491570737', 'Replied STOP'], ['0491576801', 'Replied STOP'], ['0491579212', 'Wrong number'], ['0491573087', 'Replied STOP']]
      .map(([m, why], i) => ({ org_id: ORG_ID, mobile: intl(m), reason: why, source: why.startsWith('Replied') ? 'inbound' : 'admin', opted_out_at: stamp(dn('2026-11-20') - i * 17 - supRng.int(0, 9), 11, supRng.int(0, 59)) }));
    const dncPeople = retail.filter(c => c.row && c.row.order_count > 6).slice(10, 13);
    T.do_not_contact = dncPeople.map((c, i) => ({ org_id: ORG_ID, customer_id: c.id, reason: ['Asked not to get offers', 'Complaint in October, resolved: no marketing', 'Family member of staff'][i], logged_by: 'karen@example.com.au', logged_at: stamp(dn('2026-10-02') + i * 19, 14, 10) }));
    T.loyalty_picks = loyaltyPicks;
    T.loyalty_past_winners = [];
    // referrals
    const refRng = makeRng('referrals');
    const referrers = retail.filter(c => c.row && c.row.order_count >= 8 && c.row.days_since < 60);
    T.referrals = [];
    (() => {
    for (let i = 0; i < 14; i++) {
      const c = referrers[(i * 37) % referrers.length];
      const friend = retail.find(x => x.row && x.st === c.st && x.firstDay > dn('2026-07-01') + i * 9 && x.firstDay < dn('2026-07-01') + i * 9 + 30);
      const created = friend ? friend.firstDay : dn('2026-07-10') + i * 9;
      T.referrals.push({ id: uid.uuid(), org_id: ORG_ID, referrer_customer_id: c.id, code: refCode(c.id), referee_name: friend ? friend.full : `${refRng.pick(FIRST_F)} ${refRng.pick(LAST)}`, referee_mobile: friend?.mobile ? friend.mobile.replace(/^(\d{4})(\d{3})(\d{3})$/, '$1 $2 $3') : null, first_order_date: isoOf(created), first_order_store: c.st.name, first_order_value: friend?.row ? +(internalByCust.get(friend.id)[0].sales).toFixed(2) : null, referrer_credit: 20, referee_credit: 20, notes: i === 3 ? 'Her sister-in-law, came in with a wedding dress' : i === 8 ? 'Works with him at the hospital' : null, logged_by: USER_ID, created_at: stamp(created, 11, 20), status: i < 9 ? 'credited' : i === 12 ? 'void' : 'logged', referee_customer_id: friend?.id || null, credited_at: i < 9 ? stamp(created + 3, 10, 0) : null });
    }
    })();
    // Google reviews logged by hand
    const rvRng = makeRng('reviews');
    const RV_NOTES = ['Mentioned the wedding dress came up like new', 'Quick turnaround on shirts', 'Loved the doona offer', 'Repairs done in two days', 'Friendly service from Priya', 'Suit for a funeral done same day', 'Stain on a silk blouse came out', 'Long wait at the counter on Saturday', 'Tash sorted a missing button', 'Curtains look brand new', '', '', ''];
    T.reviews_log = [];
    (() => {
    for (let i = 0; i < 38; i++) {
      const st = rvRng.weighted(STORES, [.55, .35, .1]), d = dn('2026-11-23') - Math.floor(i * 3.4) - rvRng.int(0, 2);
      const rating = rvRng.weighted([5, 4, 3, 2], [.74, .18, .05, .03]);
      T.reviews_log.push({ id: uid.uuid(), org_id: ORG_ID, store_id: st.id, customer_id: null, rating, reviewer: `${rvRng.pick(FIRST_F.concat(FIRST_M))} ${rvRng.pick(LAST).charAt(0)}.`, review_date: isoOf(d), thanks: rating >= 3 && i < 8 ? (i % 3 ? 'sent' : 'no_mobile') : null, link: null, notes: rating <= 3 ? 'Long wait at the counter on Saturday. Replied same day.' : rvRng.pick(RV_NOTES) || null, logged_by: USER_ID, created_at: stamp(d, 15, rvRng.int(0, 59)) });
    }
    })();
    // flows' last runs
    T.flow_runs = [0, 1, 2, 3, 4].map(i => { const d = TODAY - i - (i >= 2 ? 1 : 0); return { id: uid.uuid(), org_id: ORG_ID, ran_at: stamp(d, 8, 31), result: { as_of: isoOf(d - 2 - (i === 0 ? 0 : 0)), onboarding: 6 - i % 3, lapsing: 2 + (i % 2), winback: 1 + (i % 3), uncollected: i % 2, review: 4 - (i % 2) } }; });
    T.marketing_programs = [
      { kind: 'yearly', name: 'Autumn curtains', body: 'Hi {first_name}, autumn is the time to freshen curtains: 15% off at our {store} store until {ends}.', start_month: 3, start_day: 2, run_days: 21, prepare_days: 14, enabled: true, service_tag: 'curtains', pos_discount: 'Offer - Curtains 15%', filters: { max_days: 730 } },
      { kind: 'yearly', name: 'Spring racing formal wear', body: 'Hi {first_name}, racing season is here. Suits, dresses and formal wear 20% off at our {store} store until {ends}.', start_month: 10, start_day: 12, run_days: 14, prepare_days: 14, enabled: true, service_tag: 'formal', pos_discount: 'Offer - Formal 20%', filters: { max_days: 730 } },
      { kind: 'yearly', name: 'Christmas tablecloths and linen', body: 'Hi {first_name}, hosting this Christmas? Tablecloths and napkins cleaned and pressed at our {store} store. Drop off by {ends}.', start_month: 12, start_day: 1, run_days: 18, prepare_days: 14, enabled: false, service_tag: 'household', pos_discount: null, filters: { max_days: 730 } },
      { kind: 'reminder', name: 'Doona once a year', body: 'Hi {first_name}, it\'s about a year since we cleaned your doona. Winter\'s coming: bring it in to our {store} store.', service_grp: 'household', after_days: 330, months: [4, 5, 6], repeat_days: 300, enabled: true, service_tag: 'household', pos_discount: null, filters: {} },
      { kind: 'reminder', name: 'Curtains every two years', body: 'Hi {first_name}, it\'s been a while since your curtains were cleaned at our {store} store. Ask about take-down and rehang.', service_grp: 'curtains', after_days: 700, months: [], repeat_days: 365, enabled: false, service_tag: 'curtains', pos_discount: null, filters: {} },
      { kind: 'reminder', name: 'Leather and suede before winter', body: 'Hi {first_name}, leather and suede jackets cleaned and conditioned at our {store} store, ready for winter.', service_grp: 'shoes_leather', after_days: 330, months: [4, 5], repeat_days: 300, enabled: false, service_tag: 'shoes_leather', pos_discount: null, filters: {} },
    ].map(p => ({ id: uid.uuid(), org_id: ORG_ID, service_grp: null, after_days: null, months: null, repeat_days: null, start_month: null, start_day: null, run_days: null, prepare_days: null, campaign_id: null, approved_by: p.enabled ? USER_ID : null, approved_at: p.enabled ? '2026-11-03T10:00:00+11:00' : null, note: null, created_at: '2026-11-01T10:00:00+11:00', updated_at: '2026-11-03T10:00:00+11:00', ...p }));
    T.discount_types = [
      ['Offer - 20% off order', 'marketing', 1, 20], ['Offer - Doonas 40%', 'marketing', 2, 40], ['Offer - Repairs 20%', 'marketing', 3, 20], ['Offer - Curtains 15%', 'marketing', 4, 15], ['Offer - Shirts 6 for 5', 'marketing', 5, null], ['Offer - Formal 20%', 'marketing', 6, 20],
      ['Offer - 20% off 3+ items', 'marketing', null, 20], ['Welcome 10%', 'marketing', null, 10], ['Win-back 25%', 'marketing', null, 25], ['SMS $10 off', 'marketing', null, null], ['VIP Shirts 30%', 'loyalty', null, null], ['Loyalty free order', 'loyalty', null, null], ['Counter discount', 'counter', null, null], ['Staff 25%', 'staff', null, 25],
    ].map(([name, purpose, slot, exp]) => ({ org_id: ORG_ID, name, purpose, offer_slot: slot, campaign_id: null, note: null, first_seen: '2026-05-25', updated_at: '2026-11-12T10:00:00+11:00', max_pct: name === 'Counter discount' ? 20 : name === 'Loyalty free order' ? 100 : name === 'VIP Shirts 30%' ? 30 : null, max_amount: name === 'SMS $10 off' ? 10 : name === 'Counter discount' ? 40 : null, expected_pct: exp, min_order: name === 'SMS $10 off' ? 30 : null, min_gap_days: name === 'SMS $10 off' ? 60 : null }));

    /* ---------- discount lines (what the Coupons and Discounts report loads) ---------- */
    const prevOrder = new Map();
    T.discount_lines = [];
    (() => {
    { const lastSeen = new Map(); for (const o of orders) { if (o.dname && o.d >= DISC_FROM) T.discount_lines.push({ o, prev: lastSeen.get(o.cust.id) ?? null }); lastSeen.set(o.cust.id, o.d); } }
    })();
    void prevOrder;
    T.discount_agencies = []; // agency customers on a commission discount, left out of the checks (none in the demo)
    T.discount_reviews = [];
    (() => {
    {
      const flaggedFull = T.discount_lines.filter(x => x.o.dname === 'Loyalty free order');
      for (const x of flaggedFull) T.discount_reviews.push({ org_id: ORG_ID, receipt: x.o.id, discount_name: x.o.dname, outcome: 'ok', note: 'Loyalty free order winner', reviewed_by: USER_ID, reviewed_email: 'karen@example.com.au', reviewed_at: stamp(x.o.d + 2, 9, 15) });
      const jf = T.discount_lines.find(x => x.o.flagFull); if (jf) T.discount_reviews.push({ org_id: ORG_ID, receipt: jf.o.id, discount_name: jf.o.dname, outcome: 'checking', note: 'Asked Jordan, says it was a re-do. Checking the trail.', reviewed_by: USER_ID, reviewed_email: 'karen@example.com.au', reviewed_at: stamp(TODAY - 1, 16, 40) });
      const jl = T.discount_lines.filter(x => x.o.emp === 4119 && x.o.dname === 'Counter discount' && x.o.discount / (x.o.sales + x.o.discount) > .24)[0];
      if (jl) T.discount_reviews.push({ org_id: ORG_ID, receipt: jl.o.id, discount_name: jl.o.dname, outcome: 'misuse', note: 'Regular friend of staff, no reason given. Spoke to Jordan 18 Nov.', reviewed_by: USER_ID, reviewed_email: 'karen@example.com.au', reviewed_at: stamp(dn('2026-11-18'), 15, 5) });
    }
    })();

    /* ---------- uploads, locks and reports ---------- */
    T.uploads = []; T.data_locks = [];
    (() => {
    for (let i = 0; i < 9; i++) {
      const we = ASOF - i * 7, mon = we + 1, from = we - 6;
      const lbl = d => isoOf(d).split('-').reverse().join('.');
      const st = STORES.map(s => s.name);
      let nOrders = 0; for (const o of orders) if (o.d >= from && o.d <= we) nOrders++;
      const nLines = T.v_sales_week.filter(r => r.week_end === isoOf(we)).reduce((a, r) => a + r.orders, 0);
      [['services', `Sales Incoming ${lbl(from)} - ${lbl(we)}.xlsx`, 'week', nLines, 10, 12], ['orders', `Customer Orders ${lbl(from)} - ${lbl(we)}.xlsx`, null, nOrders, 10, 19], ['discounts', `Coupons and Discounts ${lbl(from)} - ${lbl(we)}.xlsx`, 'week', T.discount_lines.filter(x => weekEnd(x.o.d) === we).length, 10, 24]].forEach(([kind, file, grain, rows, h, m], j) => {
        const id = uid.uuid();
        T.uploads.push({ id, org_id: ORG_ID, kind, file_name: file, grain, date_from: isoOf(from), date_to: isoOf(we), store_ids: STORES.map(s => s.id), rows_in: rows, status: 'done', notes: null, uploaded_by: 'josie@example.com.au', uploaded_via: 'web', created_at: stamp(mon, h, m + i % 4), finished_at: stamp(mon, h, m + 1 + i % 4) });
        if (kind !== 'discounts') T.data_locks.push({ id: uid.uuid(), org_id: ORG_ID, kind: kind === 'services' ? 'sales' : 'orders', grain: kind === 'services' ? 'week' : null, date_from: isoOf(from), date_to: isoOf(we), upload_id: id, locked_at: stamp(mon, h, m + 1), locked_by: USER_ID, unlocked_at: null, unlocked_by: null, unlock_reason: null, note: 'upload' });
        void st; void j;
      });
    }
    })();
    // older periods, locked at the backfill
    (() => {
    for (let we = ASOF - 9 * 7; we >= weekEnd(D0); we -= 7) T.data_locks.push({ id: uid.uuid(), org_id: ORG_ID, kind: 'sales', grain: 'week', date_from: isoOf(we - 6), date_to: isoOf(we), upload_id: null, locked_at: '2026-10-06T09:00:00+11:00', locked_by: USER_ID, unlocked_at: null, unlocked_by: null, unlock_reason: null, note: 'backfill' });
    })();
    (() => {
    for (let m = D0; m < dn('2026-11-01'); m = dn(isoOf(m + 32).slice(0, 8) + '01')) { const end = dn(isoOf(m + 32).slice(0, 8) + '01') - 1; T.data_locks.push({ id: uid.uuid(), org_id: ORG_ID, kind: 'sales', grain: 'month', date_from: isoOf(m), date_to: isoOf(end), upload_id: null, locked_at: '2026-10-06T09:00:00+11:00', locked_by: USER_ID, unlocked_at: null, unlocked_by: null, unlock_reason: null, note: 'backfill' }); T.data_locks.push({ id: uid.uuid(), org_id: ORG_ID, kind: 'orders', grain: null, date_from: isoOf(m), date_to: isoOf(end), upload_id: null, locked_at: '2026-10-06T09:00:00+11:00', locked_by: USER_ID, unlocked_at: null, unlocked_by: null, unlock_reason: null, note: 'backfill' }); }
    })();
    T.data_locks.push({ id: uid.uuid(), org_id: ORG_ID, kind: 'sales', grain: 'week', date_from: '2026-10-05', date_to: '2026-10-11', upload_id: null, locked_at: '2026-10-13T10:15:00+11:00', locked_by: USER_ID, unlocked_at: '2026-10-14T09:02:00+11:00', unlocked_by: USER_ID, unlock_reason: 'Strathdale voided a duplicate order after the week closed; reloading', note: 'upload' });
    const SCHED = [['main', ['karen@example.com.au', 'tash@example.com.au'], true], ['kf', ['karen@example.com.au', 'priya@example.com.au'], true], ['strath', ['karen@example.com.au', 'ellie@example.com.au'], false]];
    T.report_schedules = [...SCHED.map(([k, to, lab], i) => ({ id: uid.uuid(), org_id: ORG_ID, store_id: STORE_BY_KEY[k].id, recipients: to, send_dow: 1, send_after: '16:00:00', enabled: true, include_labour: lab, updated_at: '2026-11-02T09:00:00+11:00', kind: 'store', _i: i })),
      { id: uid.uuid(), org_id: ORG_ID, store_id: null, recipients: ['karen@example.com.au'], send_dow: 1, send_after: '16:00:00', enabled: false, include_labour: false, updated_at: '2026-11-02T09:00:00+11:00', kind: 'marketing' }];
    T.report_runs = [];
    (() => {
    for (let i = 0; i < 8; i++) for (const s of T.report_schedules.filter(x => x.kind === 'store')) T.report_runs.push({ id: uid.uuid(), schedule_id: s.id, org_id: ORG_ID, store_id: s.store_id, week_end: isoOf(ASOF - i * 7), kind: 'scheduled', status: 'sent', sent_to: s.recipients, error: null, provider_id: 're_' + uid.uuid().slice(0, 8), created_at: stamp(ASOF + 1 - i * 7, 16, 2 + s._i) });
    })();
    T.report_schedules.forEach(s => delete s._i);
    // weekly commentary from the stores
    const CMT = { main: [[0, 'Spring racing and the Gold Track cup week pushed formal wear right up. Two big curtain jobs from the new estate at Huntly. Mia off sick Thursday, Tash covered.'], [1, 'Steady. Wedding gown in for the Saturday after next; customer wants it boxed.'], [3, 'Racing week: formal wear double the usual. Ran out of suit covers on Friday.']], kf: [[0, 'Quiet Tuesday and Wednesday. Ironclad Fitness asked about a second weekly pick-up.'], [2, 'New customers from the doona flyer at the school.']], strath: [[0, 'Road works on the corner all week, car park half closed. Regulars said they would come back after.'], [1, 'Two customers asked if we are closing because of the new place across the road. Told them no.'], [4, 'Quiet. The new laundromat over the road is running $5 shirts.']] };
    T.commentary = [];
    (() => {
    for (const [k, list] of Object.entries(CMT)) for (const [i, body] of list) T.commentary.push({ org_id: ORG_ID, store_id: STORE_BY_KEY[k].id, week_end: isoOf(ASOF - i * 7), body, author: USER_ID, author_name: k === 'main' ? 'tash@example.com.au' : k === 'kf' ? 'priya@example.com.au' : 'ellie@example.com.au', updated_at: stamp(ASOF + 1 - i * 7, 9, 40) });
    })();

    T.sms_sends = sends;

    const ms = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
    return {
      T, meta: { ORG_ID, USER_ID, ASOF, TODAY, D0, isoOf, dn, dow, weekEnd, monthStart, stamp, STORES, STORE_BY_KEY, SERVICES, STAFF, STAFF_BY_ID, orders, internalByCust, accWeekly, customers, sends, refCode, OFFERS, CYCLES, cycleName, campaigns, ms, hashStr, makeRng },
    };
  }

  const api = { build };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DemoData = api;
})(typeof window !== 'undefined' ? window : globalThis);
