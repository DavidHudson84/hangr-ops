-- WeddingDay grants tidy-up (16 Dec 2026), from the security advisor after 0110.
-- Supabase gives anon and authenticated EXECUTE on new public functions by default, so revoking from PUBLIC
-- in 0110 wasn't enough: the customer-page lookup must stay with the Edge Function only, and the admin save
-- functions need a login (they check admin themselves too). Small wd helpers get a fixed search_path.
revoke execute on function public.wd_public(text) from anon, authenticated;
revoke execute on function public.wd_message_done(uuid, boolean, text, text) from anon, authenticated;
revoke execute on function public.wd_service_save(jsonb, text), public.wd_template_save(text, text, text, text, boolean, text),
  public.wd_settings_save(jsonb, text) from anon;
alter function wd.stages() set search_path = '';
alter function wd.next_stage(text, boolean) set search_path = '';
alter function wd.today() set search_path = '';
