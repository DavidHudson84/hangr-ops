// Send draft roster shifts from Hangr Ops to Employment Hero payroll as UNPUBLISHED shifts.
// Caller must be an admin of the org (two-factor on). Nothing is ever published from here: the store or
// David publishes in Employment Hero. The EH API has no delete for roster shifts, so a sent shift can be
// changed from here (PUT) only while still unpublished; removing one is done in Employment Hero.
// The EH key comes from Vault via eh_link_service(); sending is off until eh_link.write_enabled is true.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

const URL_ = Deno.env.get('SUPABASE_URL')!, SRK = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const EH = 'https://api.yourpayroll.com.au/api/v2';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
type R = any;
const loc = (t: string) => t.replace(' ', 'T').slice(0, 19);            // naive Melbourne time, as EH stores it
const addMin = (t: string, m: number) => { const d = new Date(loc(t) + 'Z'); d.setUTCMinutes(d.getUTCMinutes() + m); return d.toISOString().slice(0, 19); };
const mins = (a: string, b: string) => (new Date(loc(b) + 'Z').getTime() - new Date(loc(a) + 'Z').getTime()) / 60000;

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const svc = createClient(URL_, SRK);
  const user = createClient(URL_, ANON, { global: { headers: { Authorization: req.headers.get('Authorization') || '' } } });
  let p: R = {}; try { p = await req.json(); } catch { /* empty */ }
  try {
    const { data: u } = await user.auth.getUser(); if (!u?.user) return json({ error: 'Sign in first.' }, 401);
    const org = p.org_id;
    const { data: ok } = await user.rpc('is_org_admin', { p_org: org });
    if (!ok) return json({ error: 'Only an admin of this business can send rosters (with two-factor on).' }, 403);
    const { data: link } = await svc.rpc('eh_link_service', { p_org: org });
    if (!link?.key) return json({ error: 'Employment Hero isn’t linked for this business.' }, 400);
    if (p.action === 'status') return json({ write_enabled: link.write_enabled });
    if (p.action !== 'send') return json({ error: 'Unknown action.' }, 400);
    if (!link.write_enabled) return json({ error: 'Sending to Employment Hero is switched off. Turn it on in the roster builder first.' }, 403);

    const B = link.business_id, auth = 'Basic ' + btoa(link.key + ':');
    const eh = async (method: string, path: string, body?: unknown) => {
      const r = await fetch(EH + path, { method, headers: { Authorization: auth, 'Content-Type': 'application/json', Accept: 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const t = await r.text(); let j: R = null; try { j = t ? JSON.parse(t) : null; } catch { j = t; }
      if (!r.ok) throw new Error(`Employment Hero ${r.status}: ${typeof j === 'string' ? j.slice(0, 300) : JSON.stringify(j).slice(0, 300)}`);
      return j;
    };

    let q = svc.from('roster_drafts').select('*').eq('org_id', org).eq('week_start', p.week_start).in('status', ['draft', 'edited', 'error']);
    if (p.scope) q = q.eq('scope', p.scope);
    if (Array.isArray(p.ids) && p.ids.length) q = q.in('id', p.ids);
    const { data: rows, error: qe } = await q.order('start_at'); if (qe) throw qe;
    if (!rows?.length) return json({ sent: 0, updated: 0, failed: 0, results: [], note: 'Nothing waiting to send.' });
    if (rows.length > 400) return json({ error: 'More than 400 shifts at once; send one store or area at a time.' }, 400);

    const [{ data: staff }, { data: locs }, { data: existing }] = await Promise.all([
      svc.from('labour_staff').select('eh_employee_id,name,end_date').eq('org_id', org),
      svc.from('labour_locations').select('eh_location_id').eq('org_id', org),
      svc.from('labour_roster').select('eh_shift_id,eh_employee_id,start_at,end_at,published').eq('org_id', org)
        .gte('work_date', p.week_start).lte('work_date', new Date(new Date(p.week_start).getTime() + 6 * 864e5).toISOString().slice(0, 10))]);
    const staffOk = new Set((staff || []).map((s: R) => s.eh_employee_id)), locOk = new Set((locs || []).map((l: R) => l.eh_location_id));
    const ours = new Set(rows.map((r: R) => r.eh_shift_id).filter(Boolean));

    const results: R[] = []; let sent = 0, updated = 0, failed = 0;
    for (const r of rows) {
      const upd = async (patch: R) => { await svc.from('roster_drafts').update(patch).eq('id', r.id); };
      try {
        if (!staffOk.has(r.eh_employee_id)) throw new Error('Not an Employment Hero employee of this business.');
        if (!locOk.has(r.eh_location_id)) throw new Error('Unknown Employment Hero location.');
        const s = loc(r.start_at), e = loc(r.end_at);
        const clash = (existing || []).find((x: R) => x.eh_employee_id === r.eh_employee_id && !ours.has(x.eh_shift_id) && x.eh_shift_id !== r.eh_shift_id
          && loc(x.start_at) < e && loc(x.end_at) > s);
        if (clash) throw new Error(`Overlaps a shift already in Employment Hero (${loc(clash.start_at).slice(11, 16)}-${loc(clash.end_at).slice(11, 16)}${clash.published ? ', published' : ''}).`);
        const breaks = r.break_min > 0 ? (() => { const mid = addMin(s, Math.round((mins(s, e) - r.break_min) / 2)); return [{ startTime: mid, endTime: addMin(mid, r.break_min), isPaidBreak: false }]; })() : [];
        const body: R = { employeeId: r.eh_employee_id, locationId: r.eh_location_id, startTime: s, endTime: e, breaks, notes: r.notes || '' };
        let res: R;
        if (r.eh_shift_id) {
          const cur = (await eh('GET', `/business/${B}/rostershift?filter.fromDate=${r.work_date}&filter.toDate=${r.work_date}`) || [])
            .find((x: R) => x.id === r.eh_shift_id);
          if (!cur) throw new Error('This shift is no longer in Employment Hero (deleted there?). Remove it here and add it again.');
          if (cur.published) { await upd({ status: 'published', error: 'Already published in Employment Hero; change it there.' }); results.push({ id: r.id, status: 'published' }); continue; }
          res = await eh('PUT', `/business/${B}/rostershift/${r.eh_shift_id}`, { ...body, id: r.eh_shift_id });
          updated++;
        } else {
          res = await eh('POST', `/business/${B}/rostershift?publish=false`, body);
          sent++;
        }
        const id = res?.id ?? r.eh_shift_id;
        if (!id) throw new Error('Employment Hero didn’t return a shift id.');
        if (res?.published) throw new Error('Employment Hero marked this shift published. Check it there.');
        await upd({ status: 'sent', eh_shift_id: id, error: null, sent_at: new Date().toISOString() });
        await svc.from('labour_roster').upsert({ org_id: org, eh_shift_id: id, eh_employee_id: r.eh_employee_id, work_date: r.work_date, start_at: s, end_at: e,
          hours: Math.round((mins(s, e) - r.break_min) / 60 * 1000) / 1000, eh_location_id: r.eh_location_id, published: false });
        results.push({ id: r.id, status: 'sent', eh_shift_id: id });
      } catch (err) {
        failed++; const m = String((err as Error).message || err).slice(0, 400);
        await upd({ status: 'error', error: m }); results.push({ id: r.id, status: 'error', error: m });
      }
    }
    return json({ sent, updated, failed, results });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
