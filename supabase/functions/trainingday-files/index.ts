// TrainingDay: signed links (1 hour) for a guide's screenshots in the private 'training' bucket.
// Works for an email login (Authorization header) or a SameDay PIN session (token in the body):
// the caller must be able to open the course through tr_course, and only files named in that
// course's body are signed.
import { createClient } from 'jsr:@supabase/supabase-js@2';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'content-type': 'application/json' } });
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  let p: { slug?: string; files?: string[]; token?: string | null };
  try { p = await req.json(); } catch { return json({ error: 'Bad request.' }, 400); }
  const slug = String(p.slug ?? ''), files = Array.isArray(p.files) ? p.files.slice(0, 100).map(String) : [];
  const auth = req.headers.get('Authorization') ?? '';
  const user = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!,
    auth.startsWith('Bearer ') && !p.token ? { global: { headers: { Authorization: auth } } } : {});
  const { data: c, error } = await user.rpc('tr_course', { p_slug: slug, p_token: p.token ?? null });
  if (error || !c) return json({ error: error?.message ?? 'Not allowed.' }, 403);
  const { data: home } = await user.rpc('tr_home', { p_token: p.token ?? null });
  const org = home?.me?.org_id;
  const bodyText = JSON.stringify(c.body ?? {});
  const ok = files.filter((f) => /^[\w.-]+$/.test(f) && bodyText.includes(`"${f}"`));
  if (!org || !ok.length) return json({ urls: {} });
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: signed } = await admin.storage.from('training').createSignedUrls(ok.map((f) => `${org}/${slug}/${f}`), 3600);
  const urls: Record<string, string> = {};
  (signed ?? []).forEach((s, i) => { if (s.signedUrl) urls[ok[i]] = s.signedUrl; });
  return json({ urls });
});
