-- 0070 (1 Dec 2026): the VA / review RPCs are for signed-in users only (each also checks can_run_draw)
revoke execute on function public.customer_fixup_skip(uuid, uuid, text, text), public.customer_fixups(uuid), public.data_health(uuid),
  public.referral_lookup(uuid, text), public.replies_list(uuid, text, int), public.reply_set(uuid, text, text),
  public.review_log(uuid, uuid, int, text, date, text, text, uuid, boolean), public.review_match(uuid, uuid, text), public.review_recent(uuid, int),
  public.va_code_note(uuid, text, text, text), public.va_codes(uuid), public.va_dnc_add(uuid, uuid, text), public.va_optout_add(uuid, text, text),
  public.va_optouts(uuid) from public, anon;
grant execute on function public.customer_fixup_skip(uuid, uuid, text, text), public.customer_fixups(uuid), public.data_health(uuid),
  public.referral_lookup(uuid, text), public.replies_list(uuid, text, int), public.reply_set(uuid, text, text),
  public.review_log(uuid, uuid, int, text, date, text, text, uuid, boolean), public.review_match(uuid, uuid, text), public.review_recent(uuid, int),
  public.va_code_note(uuid, text, text, text), public.va_codes(uuid), public.va_dnc_add(uuid, uuid, text), public.va_optout_add(uuid, text, text),
  public.va_optouts(uuid) to authenticated;
