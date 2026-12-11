-- TrainingDay: admins can mark people as done on a course without taking it (long-serving staff
-- and the induction), and a course's due dates count from the day it goes live, not from when
-- its rule was set while it was still a draft.
create or replace function public.tr_mark_done(p_people uuid[], p_course uuid, p_note text default null)
returns int language plpgsql security definer set search_path to '' as $function$
declare w record; c training.courses; n int;
begin
  select * into w from training.who(null);
  if not w.is_admin then raise exception 'Admins only.'; end if;
  select * into c from training.courses where id = p_course and (org_id is null or org_id = w.org_id);
  if c.id is null then raise exception 'Course not found.'; end if;
  insert into training.results (org_id, person_id, course_id, kind, passed, note, by_person, by_user, course_version, source)
  select w.org_id, p.id, c.id, 'imported', true, coalesce(nullif(trim(p_note), ''), 'Marked done by an admin'), w.person_id, auth.uid(), c.version, 'admin'
    from public.people p where p.id = any(p_people) and p.org_id = w.org_id;
  get diagnostics n = row_count;
  return n;
end $function$;
revoke all on function public.tr_mark_done(uuid[], uuid, text) from public, anon;
grant execute on function public.tr_mark_done(uuid[], uuid, text) to authenticated;

create or replace function public.tr_set_status(p_course uuid, p_status text)
returns void language plpgsql security definer set search_path to '' as $function$
declare w record; was text;
begin
  select * into w from training.who(null);
  if not w.is_admin then raise exception 'Admins only.'; end if;
  if p_status not in ('draft','live','retired') then raise exception 'Bad status.'; end if;
  select status into was from training.courses
   where id = p_course and (org_id = w.org_id or (org_id is null and public.is_platform_admin()));
  if was is null then raise exception 'Course not found.'; end if;
  update training.courses set status = p_status, updated_at = now(), updated_by = auth.uid() where id = p_course;
  if p_status = 'live' and was <> 'live' then
    update training.rules set updated_at = now() where course_id = p_course and org_id = w.org_id;
  end if;
end $function$;

-- The induction: required for everyone, 14 days, no refresher. It shows to staff only once live.
insert into training.rules (org_id, course_id, everyone, due_days, refresh_months)
select org_id, id, true, 14, null from training.courses
 where org_id = 'ac49e05b-ba30-4e0e-922d-b3556025cb48' and slug = 'induction'
on conflict do nothing;
