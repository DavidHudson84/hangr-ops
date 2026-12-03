/* Hangr Ops demo: small adjustments, loaded after app.js, so the app reads as a three-store business
   (Main St Dry Cleaners) instead of the business it was built for. Nothing in the app's own files changes.
   1. Trims the app's tab and label constants (no Dr Drapes, store codes for the KPI keys).
   2. Rewrites a few hard-coded sentences as each screen renders (names, notes that only fit the original).
   3. Keeps links to the real POS from going anywhere. */
(function () {
  'use strict';

  /* ---------- 1. constants (top-level consts in the app scripts can be changed in place) ---------- */
  const dropKeys = (arr, keys) => { for (let i = arr.length - 1; i >= 0; i--) if (keys.includes(arr[i][0])) arr.splice(i, 1); };
  dropKeys(LB_TABS, ['drdrapes']);
  for (const g of LB_GROUPS) for (let i = g[1].length - 1; i >= 0; i--) if (g[1][i] === 'drdrapes') g[1].splice(i, 1);
  dropKeys(AREAS, ['dr_drapes']); delete AREA_NAME.dr_drapes;
  delete SECTION_NAMES.dr_drapes;
  SECTION_NAMES.wash_fold = 'Wash & fold';
  STREAMS.forEach(s => { if (s[0] === 'wash_fold') s[1] = 'Wash & fold and linen'; });
  dropKeys(STREAMS, ['restoration']); // the demo business does no restoration work
  delete SECTION_NAMES.restoration; delete OH_NAMES.restoration;
  STREAM_NAMES.wash_fold = 'Wash & fold and linen';
  for (const k of Object.keys(RETAIL_PRE)) delete RETAIL_PRE[k];
  Object.assign(RETAIL_PRE, { main_st: 'MST', kangaroo_flat: 'KFL', strathdale: 'STD' });
  FOOT = ' Karen from Main St Dry Cleaners here. Reply STOP to opt out.';

  /* ---------- 2. sentences written for the original business ---------- */
  const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const TEXT = [
    [/Wash & fold also counts the linen and uniform customers billed straight from Xero.*?so the week can swing with invoicing\./s, ''],
    [/Dry cleaning, The Butler and South Kingsville use the average/g, 'Dry cleaning and Strathdale use the average'],
    [/ \(Shoe Repairs goes to a cobbler and isn't included\)/g, ''],
    [/from every store that sends its repairs here/g, 'from every store, all repaired in the Main Street workroom'],
    [/Shoe Repairs is left out because a cobbler does that work.*?count as Seddon counter\)\./s, 'Repair wages are the Alterations section: Rosa, who does every store\'s repairs from the Main Street workroom.'],
    [/Salaried staff \(Rhonda at Albert Park\)/g, 'Salaried staff (Tash at Main Street)'],
    [/ Restoration isn't in the plant total because its work comes by the job, not by the piece\./g, ''],
    [/ \+ restoration and linen billed in Xero/g, ''],
    [/Sales are retail, commercial and restoration; labour/g, 'Sales are retail and commercial; labour'],
    [/MDC sales are retail, commercial and restoration; MDC labour is every position outside Dr Drapes, stores included\./g, 'Sales are retail and commercial; labour is every position, stores included.'],
    [/ ?excl\. shoe repairs/g, ''], [/, shoe repairs left out/g, ''],
    [/David and Annalise aren't paid through Employment Hero, so management shows no cost\. People not on the payroll \(e\.g\. Huward\) carry/g, 'Karen isn\'t paid through Employment Hero, so her box shows no cost. People not on the payroll carry'],
    [/Seeded from the position descriptions in OneDrive and the Employment Hero staff list\./g, 'Seeded from your position descriptions and the Employment Hero staff list.'],
    [/MDC labour a week \(ex Dr Drapes\)/g, 'Labour a week'], [/MDC wage %/g, 'Business wage %'],
    [/MDC sales are retail, commercial and restoration; MDC labour is every position outside Dr Drapes, stores included\./g, 'Sales are retail, commercial and restoration; labour is every position, stores included.'],
    [/From Xero \(Jim Hudson Family Trust\), /g, 'From Xero, '],
    [/ Restoration and Dr Drapes lines are split out by account code, so one customer can appear under more than one stream\./g, ''],
    [/\(events, Dennison's\)/g, '(events, one-off jobs)'],
    [/New business for the consulting arm: ask Claude to add it \(one org, its stores and its POS names\)\./g, 'To add a store, ask Hangr support for it with its POS name.'],
    [/, South Kingsville excluded/g, ''],
    [new RegExp(reEsc(METRIC_HELP), 'g'), 'plant · stream:shirts · stream:dry_cleaning · stream:wash_fold · stream:restoration · store:main_st (kangaroo_flat, strathdale) · yoy:retail · yoy:commercial · yoy:restoration · yoy:retail:MST (KFL, STD)'],
    [/they get \$75 off their first order with us, and you get \$75 credit/g, 'they get $20 off their first order with us, and you get $20 credit'],
    [/Huward's backfill/g, 'the backfill'], [/Huward's/g, 'the VA\'s'], [/Huward/g, 'the VA'],
    [/Master Dry Cleaners/g, 'Main St Dry Cleaners'], [/Master DC/g, 'Main St DC'], [/MasterDC/g, 'MainStDC'],
    [/\bDavid\b/g, 'Karen'], [/\bJess\b/g, 'Tash'], [/\bPeri\b/g, 'Priya'], [/\bBaburam\b/g, 'Raj'],
  ];
  const TRIGGER = /The Butler|Shoe Repairs goes|sends its repairs here|\$75|restoration|Restoration|Wash & fold also|Shoe Repairs is|Rhonda|shoe repairs|Annalise|OneDrive|MDC|Jim Hudson|Dennison|consulting arm|South Kingsville|store:albert_park|Huward|Master|David|Jess|Peri|Baburam/;
  const fixText = t => { for (const [re, to] of TEXT) t = t.replace(re, to); return t; };
  function fix(root) {
    if (!root || root.nodeType !== 1 && root.nodeType !== 3) return;
    if (root.nodeType === 3) { if (TRIGGER.test(root.nodeValue)) root.nodeValue = fixText(root.nodeValue); return; }
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (TRIGGER.test(n.nodeValue)) n.nodeValue = fixText(n.nodeValue);
    root.querySelectorAll('[placeholder],[title]').forEach(el => { for (const a of ['placeholder', 'title']) { const v = el.getAttribute(a); if (v && TRIGGER.test(v)) el.setAttribute(a, fixText(v)); } });
    // options that only fit the original business
    root.querySelectorAll('option[value="drdrapes"],option[value="dr_drapes"]').forEach(o => o.remove());
    // no restoration in the demo business: the group tile and the account filter option go
    root.querySelectorAll('.tile .l').forEach(l => { if (l.textContent.trim() === 'Restoration') l.closest('.tile').remove(); });
    root.querySelectorAll('#fStream option[value="restoration"]').forEach(o => o.remove());
    // the plan card's Dr Drapes tile
    root.querySelectorAll('.tile .l').forEach(l => { if (/Dr Drapes wage %/.test(l.textContent)) l.closest('.tile').remove(); });
    // the same name twice in a dropdown (e.g. owners): keep the selected one
    root.querySelectorAll('select').forEach(sel => {
      const seen = new Map();
      [...sel.options].forEach(o => { const k = o.textContent.trim(); const prev = seen.get(k); if (!prev) { seen.set(k, o); return; } if (o.selected && !prev.selected) { prev.remove(); seen.set(k, o); } else o.remove(); });
    });
    // 3. links to the real POS go nowhere in the demo
    root.querySelectorAll('a[href*="pos.mydrycleaning"]').forEach(a => { a.removeAttribute('href'); a.title = 'Opens the order in your POS'; a.style.cursor = 'pointer'; a.style.textDecoration = 'underline'; a.style.textDecorationColor = 'var(--brass)'; });
  }
  const watch = el => new MutationObserver(ms => { for (const m of ms) m.addedNodes.forEach(fix); }).observe(el, { childList: true, subtree: true });
  watch(document.getElementById('app'));
  watch(document.getElementById('nav'));
  fix(document.body);
})();
