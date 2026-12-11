-- Three trigger helpers came across from SameDay with no fixed search path (security advisor).
alter function sameday.no_hard_delete_run_stop() set search_path = sameday, extensions, pg_temp;
alter function sameday.snap_fortnightly_anchor() set search_path = sameday, extensions, pg_temp;
alter function sameday.touch_updated_at() set search_path = sameday, extensions, pg_temp;
