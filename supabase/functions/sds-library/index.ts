// sds-library: puts a supplier safety data sheet into the Hangr SDS library as a PENDING version.
// Plan: AIOS plans/2026-12-18-hangr-sds-library-build.md (Step 3). Replaces sameday-sds-upload, which overwrote files.
// Never overwrites: each file is stored at lib/<supplier>/<product>/<issued>-<sha8>.pdf in the public
// 'sameday-sds' bucket, and a file the library already holds (same SHA-256) is refused as a duplicate.
// Nothing goes live here: David approves each version (sds.version_approve), which updates every linked register.
// Callers: the loader key (scripts/hangr_ops/sds_upload.py, checked with training_key_ok against the org),
// or a signed-in platform owner (Workroom).
// Body: { key?, org?, supplier: "<supplier slug>", product: "<product name or slug>", version?, issued?: "YYYY-MM-DD",
//         file_name?, b64, source?: "supplier_email"|"supplier_site"|"hangr", source_ref?, fields?: {hazards, ppe, ...} }
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
const URL_ = Deno.env.get('SUPABASE_URL')!;
const sb = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const slug = (s: string) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const FIELDS = ['hazardous', 'signal_word', 'hazards', 'ppe', 'first_aid', 'dangerous_goods', 'dg_class', 'un_number', 'packing_group'];

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  let b: Record<string, any>;
  try { b = await req.json(); } catch { return json(400, { error: 'bad json' }); }

  // Who is calling: loader key for an org, or the platform owner's own session.
  let by = '';
  if (b.key) {
    if (!b.org) return json(400, { error: 'org needed with key' });
    const { error } = await sb.rpc('training_key_ok', { p_key: b.key, p_org: b.org });
    if (error) return json(403, { error: 'key refused' });
    by = 'loader';
  } else {
    const auth = req.headers.get('Authorization') || '';
    const user = createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
    const { data, error } = await user.rpc('is_platform_admin');
    if (error || data !== true) return json(403, { error: 'Hangr only' });
    by = 'platform owner';
  }

  if (!b.supplier || !b.product || !b.b64) return json(400, { error: 'supplier, product and b64 needed' });
  if (b.issued && !/^\d{4}-\d{2}-\d{2}$/.test(b.issued)) return json(400, { error: 'issued must be YYYY-MM-DD' });
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(b.b64), c => c.charCodeAt(0)); } catch { return json(400, { error: 'b64 is not base64' }); }
  if (bytes.length > 15_000_000) return json(413, { error: 'over 15 MB' });
  if (String.fromCharCode(...bytes.slice(0, 4)) !== '%PDF') return json(400, { error: 'not a PDF' });
  const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(x => x.toString(16).padStart(2, '0')).join('');

  const path = `lib/${slug(b.supplier)}/${slug(b.product)}/${b.issued || 'undated'}-${sha.slice(0, 8)}.pdf`;
  const fields: Record<string, unknown> = {};
  for (const f of FIELDS) if (b.fields && f in b.fields) fields[f] = b.fields[f];
  const record = {
    supplier: b.supplier, product: b.product, version: b.version ?? null, issued: b.issued ?? null,
    file_path: path, file_name: b.file_name ?? null, sha256: sha, bytes: bytes.length,
    source: ['supplier_email', 'supplier_site', 'client_upload', 'hangr'].includes(b.source) ? b.source : 'hangr',
    source_ref: b.source_ref ?? `upload by ${by}`, ...fields,
  };

  // Record first (refuses duplicates and unknown suppliers before anything is stored).
  const { data: rec, error: re } = await sb.rpc('sds_upload_record', { p: record });
  if (re) return json(400, { error: re.message });
  if (rec.duplicate) return json(409, { error: 'this exact file is already in the library', version_id: rec.version_id });

  const { error: ue } = await sb.storage.from('sameday-sds').upload(path, bytes, { contentType: 'application/pdf', upsert: false });
  if (ue && !/exists/i.test(ue.message)) {
    // Leave no pending version pointing at a file that isn't there.
    await sb.rpc('sds_upload_record_undo', { p_version: rec.version_id }).then(() => {}, () => {});
    return json(500, { error: ue.message });
  }
  return json(200, { ok: true, pending: true, path, sha256: sha, bytes: bytes.length, product_id: rec.product_id, version_id: rec.version_id });
});
