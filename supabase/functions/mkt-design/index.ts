// Hangr Marketing design renderer's door into the database (hangr-workers design/render.py, worker key).
//   {mode:'jobs', key}                          hands out up to 20 queued designs with their brand, plus a signed
//                                               link to the design's photo if it has one (and fields.photo2_url
//                                               for an infographic's second, 'after' photo)
//   {mode:'done', key, id, files:[{name,type,b64}]}  stores the PNG / PDF in the private marketing bucket at
//                                               <org>/designs/<id>/<name> and marks the design done
//   {mode:'done', key, id, error}               marks it failed with the reason
// The worker key is checked in the database (app.worker_ok); only its sha256 is stored.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

const URL_ = Deno.env.get('SUPABASE_URL')!, SRK = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const MIME = new Set(['image/png', 'application/pdf', 'image/jpeg']);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const body = await req.json();
    const key = String(body.key || '');
    if (!key) return json({ error: 'worker key missing' }, 401);
    const sb = createClient(URL_, SRK, { auth: { persistSession: false } });

    if (body.mode === 'jobs') {
      const { data, error } = await sb.rpc('mkt_design_jobs', { p_key: key });
      if (error) return json({ error: error.message }, /worker key/.test(error.message) ? 401 : 500);
      const jobs = (data || []) as any[];
      for (const j of jobs) {
        const p = j.fields?.photo;
        if (p && typeof p === 'string' && p.startsWith(j.org_id + '/')) {
          const { data: s } = await sb.storage.from('marketing').createSignedUrl(p, 3600);
          j.photo_url = s?.signedUrl || null;
        }
        // infographics (before / after) carry a second photo: its signed link rides in the fields as photo2_url
        const p2 = j.fields?.photo2;
        if (p2 && typeof p2 === 'string' && p2.startsWith(j.org_id + '/')) {
          const { data: s } = await sb.storage.from('marketing').createSignedUrl(p2, 3600);
          j.fields.photo2_url = s?.signedUrl || '';
        }
      }
      return json({ jobs });
    }

    if (body.mode === 'done') {
      const id = String(body.id || '');
      // the key is checked before anything is written: a wrong key stores nothing
      const { data: ok, error: kErr } = await sb.rpc('mkt_worker_check', { p_key: key });
      if (kErr || ok !== true) return json({ error: 'worker key not valid' }, 401);
      const { data: d, error: dErr } = await sb.from('mkt_designs').select('id, org_id, status').eq('id', id).maybeSingle();
      if (dErr || !d) return json({ error: 'design not found' }, 404);
      if (body.error) {
        const { error } = await sb.rpc('mkt_design_done', { p_key: key, p_id: id, p_files: null, p_error: String(body.error).slice(0, 500) });
        return error ? json({ error: error.message }, 500) : json({ ok: true });
      }
      const files: any[] = [];
      for (const f of (body.files || []).slice(0, 6)) {
        const type = String(f.type || '');
        if (!MIME.has(type)) return json({ error: `file type ${type} not allowed` }, 400);
        const name = String(f.name || 'design').replace(/[^\w.\-]+/g, '_').slice(-80);
        const bytes = Uint8Array.from(atob(String(f.b64 || '')), c => c.charCodeAt(0));
        if (bytes.length > 20 * 1024 * 1024) return json({ error: `${name} is over 20 MB` }, 400);
        const path = `${d.org_id}/designs/${id}/${name}`;
        const { error } = await sb.storage.from('marketing').upload(path, bytes, { contentType: type, upsert: true });
        if (error) return json({ error: error.message }, 500);
        files.push({ path, name, type, size: bytes.length });
      }
      const { error } = await sb.rpc('mkt_design_done', { p_key: key, p_id: id, p_files: files, p_error: null });
      return error ? json({ error: error.message }, 500) : json({ ok: true, files });
    }
    return json({ error: 'unknown mode' }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
