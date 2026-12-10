// training-upload: puts one guide screenshot into the private 'training' bucket.
// Called by scripts/hangr_ops/training_publish.py with the loader key (checked by training_key_ok).
// Body: { key, org, path: "<guide slug>/<file>", type, b64 }. Stored at <org>/<path>, overwriting.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  let b: { key?: string; org?: string; path?: string; type?: string; b64?: string };
  try { b = await req.json(); } catch { return json(400, { error: 'bad json' }); }
  if (!b.key || !b.org || !b.path || !b.b64) return json(400, { error: 'key, org, path and b64 needed' });
  if (!/^[a-z0-9-]+\/[A-Za-z0-9._-]+$/.test(b.path)) return json(400, { error: 'path must be <slug>/<file>' });
  if (!/^(image\/(png|jpeg|webp|gif)|video\/mp4)$/.test(b.type || '')) return json(400, { error: 'images or mp4 only' });
  const { error: ke } = await sb.rpc('training_key_ok', { p_key: b.key, p_org: b.org });
  if (ke) return json(403, { error: 'key refused' });
  const bytes = Uint8Array.from(atob(b.b64), c => c.charCodeAt(0));
  if (bytes.length > 8_000_000) return json(413, { error: 'over 8 MB' });
  const { error } = await sb.storage.from('training').upload(`${b.org}/${b.path}`, bytes, { contentType: b.type, upsert: true });
  if (error) return json(500, { error: error.message });
  return json(200, { ok: true, path: `${b.org}/${b.path}`, bytes: bytes.length });
});
