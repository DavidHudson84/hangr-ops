// sds-library: supplier safety data sheets into the Hangr SDS library.
// Plan: AIOS plans/2026-12-18-hangr-sds-library-build.md (Steps 3, 5, 6). Replaces sameday-sds-upload, which overwrote files.
// Actions:
//   (default) add  loader key or platform owner. Stores the PDF at lib/<supplier>/<product>/<issued>-<sha8>.pdf in the
//                  public 'sameday-sds' bucket and records a PENDING version. Never overwrites; same SHA-256 = duplicate.
//   submit         SameDay office staff (their own token): a sheet for Hangr to check. Stored privately in 'sds-inbox'
//                  at inbox/<business>/<uuid>.pdf, recorded in sds.submissions. Nothing is shared until David takes it.
//   sign           platform owner: a one-hour link to a submission's private file.
//   accept         platform owner: copies a submission's file into the library as a pending version of the named
//                  product (created if new), marks the submission accepted and links the register row it came from.
// Nothing goes live here: David approves each version (sds.version_approve), which updates every linked register.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
const URL_ = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const sb = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const slug = (s: string) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const FIELDS = ['hazardous', 'signal_word', 'hazards', 'ppe', 'first_aid', 'dangerous_goods', 'dg_class', 'un_number', 'packing_group'];
const hex = async (bytes: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(x => x.toString(16).padStart(2, '0')).join('');

function pdfBytes(b64: string): Uint8Array | string {
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); } catch { return 'b64 is not base64'; }
  if (bytes.length > 15_000_000) return 'over 15 MB';
  if (String.fromCharCode(...bytes.slice(0, 4)) !== '%PDF') return 'not a PDF';
  return bytes;
}

// Store a file in the library and record it as a pending version.
async function addToLibrary(bytes: Uint8Array, b: Record<string, any>, sourceRef: string) {
  const sha = await hex(bytes);
  const path = `lib/${slug(b.supplier)}/${slug(b.product)}/${b.issued || 'undated'}-${sha.slice(0, 8)}.pdf`;
  const fields: Record<string, unknown> = {};
  for (const f of FIELDS) if (b.fields && f in b.fields) fields[f] = b.fields[f];
  const record = {
    supplier: b.supplier, product: b.product, version: b.version || null, issued: b.issued || null,
    file_path: path, file_name: b.file_name ?? null, sha256: sha, bytes: bytes.length,
    source: ['supplier_email', 'supplier_site', 'client_upload', 'hangr'].includes(b.source) ? b.source : 'hangr',
    source_ref: b.source_ref ?? sourceRef, ...fields,
  };
  const { data: rec, error: re } = await sb.rpc('sds_upload_record', { p: record });
  if (re) return json(400, { error: re.message });
  if (rec.duplicate) return json(409, { error: 'this exact file is already in the library', version_id: rec.version_id });
  const { error: ue } = await sb.storage.from('sameday-sds').upload(path, bytes, { contentType: 'application/pdf', upsert: false });
  if (ue && !/exists/i.test(ue.message)) {
    await sb.rpc('sds_upload_record_undo', { p_version: rec.version_id }).then(() => {}, () => {});
    return json(500, { error: ue.message });
  }
  return { path, sha, bytes: bytes.length, product_id: rec.product_id, version_id: rec.version_id };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  let b: Record<string, any>;
  try { b = await req.json(); } catch { return json(400, { error: 'bad json' }); }
  const auth = req.headers.get('Authorization') || '';

  // Office staff send a sheet for Hangr to check (their own token decides whether they may).
  if (b.action === 'submit') {
    if (!b.business || !b.product || !b.b64) return json(400, { error: 'business, product and the PDF are needed' });
    const bytes = pdfBytes(b.b64);
    if (typeof bytes === 'string') return json(400, { error: bytes });
    const path = `inbox/${b.business}/${crypto.randomUUID()}.pdf`;
    const user = createClient(URL_, ANON, { global: { headers: { Authorization: auth } }, db: { schema: 'sameday' } });
    const { data: id, error } = await user.rpc('sds_submit', {
      p_business: b.business, p_chemical: b.chemical || null, p_supplier: b.supplier || null, p_product: b.product,
      p_note: b.note || null, p_path: path, p_sha: await hex(bytes) });
    if (error) return json(403, { error: error.message });
    const { error: ue } = await sb.storage.from('sds-inbox').upload(path, bytes, { contentType: 'application/pdf', upsert: false });
    if (ue) {
      await sb.rpc('sds_submission_drop', { p_id: id });
      return json(500, { error: ue.message });
    }
    return json(200, { ok: true, submission_id: id });
  }

  // Everything else: loader key for an org, or the platform owner's own session.
  let by = '';
  if (b.key) {
    if (!b.org) return json(400, { error: 'org needed with key' });
    const { error } = await sb.rpc('training_key_ok', { p_key: b.key, p_org: b.org });
    if (error) return json(403, { error: 'key refused' });
    by = 'loader';
  } else {
    const user = createClient(URL_, ANON, { global: { headers: { Authorization: auth } } });
    const { data, error } = await user.rpc('is_platform_admin');
    if (error || data !== true) return json(403, { error: 'Hangr only' });
    by = 'platform owner';
  }

  if (b.action === 'sign' || b.action === 'accept') {
    if (by !== 'platform owner') return json(403, { error: 'Hangr only' });
    const { data: s, error } = await sb.rpc('sds_submission_get', { p_id: b.submission });
    if (error || !s) return json(404, { error: 'no such submission' });
    if (!s.file_path) return json(400, { error: 'this submission has no file' });
    if (b.action === 'sign') {
      const { data: u, error: se } = await sb.storage.from('sds-inbox').createSignedUrl(s.file_path, 3600);
      if (se) return json(500, { error: se.message });
      return json(200, { url: u.signedUrl });
    }
    if (s.status !== 'pending') return json(400, { error: 'submission is not pending' });
    if (!b.supplier || !b.product) return json(400, { error: 'supplier and product needed' });
    if (b.issued && !/^\d{4}-\d{2}-\d{2}$/.test(b.issued)) return json(400, { error: 'issued must be YYYY-MM-DD' });
    const { data: blob, error: de } = await sb.storage.from('sds-inbox').download(s.file_path);
    if (de || !blob) return json(500, { error: de?.message || 'file missing' });
    const r = await addToLibrary(new Uint8Array(await blob.arrayBuffer()),
      { ...b, source: 'client_upload', file_name: s.product_text + '.pdf' }, `submission ${s.id}`);
    if (r instanceof Response) return r;
    const { error: te } = await sb.rpc('sds_submission_taken', { p_id: s.id, p_product: r.product_id, p_version: r.version_id });
    if (te) return json(500, { error: te.message });
    return json(200, { ok: true, pending: true, ...r });
  }

  if (!b.supplier || !b.product || !b.b64) return json(400, { error: 'supplier, product and b64 needed' });
  if (b.issued && !/^\d{4}-\d{2}-\d{2}$/.test(b.issued)) return json(400, { error: 'issued must be YYYY-MM-DD' });
  const bytes = pdfBytes(b.b64);
  if (typeof bytes === 'string') return json(400, { error: bytes });
  const r = await addToLibrary(bytes, b, `upload by ${by}`);
  if (r instanceof Response) return r;
  return json(200, { ok: true, pending: true, ...r });
});
