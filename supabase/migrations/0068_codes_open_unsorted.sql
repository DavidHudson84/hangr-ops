-- 0068 (1 Dec 2026): in data_health, a discount whose purpose is 'unsorted' counts as not described yet
do $$ declare d text := pg_get_functiondef('public.data_health'::regproc);
begin
  d := replace(d, 'where org_id = p_org and purpose is null and va_note is null', 'where org_id = p_org and coalesce(purpose, ''unsorted'') = ''unsorted'' and va_note is null');
  execute d;
end $$;
