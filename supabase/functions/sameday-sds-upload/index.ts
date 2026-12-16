// sameday-sds-upload: puts one safety data sheet PDF into the public 'sameday-sds' bucket.
// Used by scripts/hangr_ops/sds_upload.py when SDS arrive by email; the office uploads from
// SameDay > Chemicals instead. Checked with the loader key (training_key_ok against the MDC org).
// Body: { key, org, path: "<file>.pdf", b64 }. Stored at mdc/<path>, overwriting.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  let b: { key?: string; org?: string; path?: string; b64?: string };
  try { b = await req.json(); } catch { return json(400, { error: 'bad json' }); }
  if (!b.key || !b.org || !b.path || !b.b64) return json(400, { error: 'key, org, path and b64 needed' });
  if (!/^[A-Za-z0-9._-]+\.pdf$/.test(b.path)) return json(400, { error: 'path must be <file>.pdf' });
  const { error: ke } = await sb.rpc('training_key_ok', { p_key: b.key, p_org: b.org });
  if (ke) return json(403, { error: 'key refused' });
  const bytes = Uint8Array.from(atob(b.b64), c => c.charCodeAt(0));
  if (bytes.length > 15_000_000) return json(413, { error: 'over 15 MB' });
  if (String.fromCharCode(...bytes.slice(0, 4)) !== '%PDF') return json(400, { error: 'not a PDF' });
  const { error } = await sb.storage.from('sameday-sds').upload(`mdc/${b.path}`, bytes, { contentType: 'application/pdf', upsert: true });
  if (error) return json(500, { error: error.message });
  return json(200, { ok: true, path: `mdc/${b.path}`, bytes: bytes.length });
});
