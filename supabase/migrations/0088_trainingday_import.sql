-- TrainingDay: bring a Hangr Consultant business's own courses and quiz results across.
-- Safe to run again (after Saturday's final Consultant copy): courses upsert by consultant id,
-- results skip any Consultant result id already imported. People are matched by their Hangr
-- login, then email, then name; anyone unmatched is listed, never guessed.
create or replace function training.import_consultant(p_business uuid, p_org uuid)
returns jsonb language plpgsql security definer set search_path = public, training, pg_temp as $$
declare
  b jsonb; c jsonb; t jsonb; v_course uuid; v_person uuid; v_email text;
  n_courses int := 0; n_res int := 0; n_skip int := 0; unmatched jsonb := '[]'; nocourse jsonb := '[]';
begin
  select data into b from consultant.businesses where id = p_business;
  if b is null then raise exception 'No Consultant business %', p_business; end if;

  for c in select * from jsonb_array_elements(coalesce(b->'customCourses', '[]')) loop
    insert into training.courses (org_id, slug, kind, title, blurb, area, minutes, body, status, reviewed, source, sort)
    values (p_org, 'consultant-' || lower(c->>'id'), 'course', c->>'title', c->>'blurb', 'Our own', (c->>'minutes')::int,
      jsonb_build_object('consultant_id', c->>'id',
        'lessons', (select coalesce(jsonb_agg(jsonb_build_object('title', l->>'h', 'md', l->>'body')), '[]') from jsonb_array_elements(coalesce(c->'lessons', '[]')) l),
        'questions', (select coalesce(jsonb_agg(jsonb_build_object('q', q->>'q', 'a', q->'a', 'correct', (q->>'correct')::int, 'why', q->>'why')), '[]') from jsonb_array_elements(coalesce(c->'quiz', '[]')) q)),
      case when c->>'status' = 'published' then 'live' else 'draft' end, c->>'reviewed',
      regexp_replace(coalesce(c->>'source', ''), '^Our procedure — ', ''), 60)
    on conflict (coalesce(org_id, '00000000-0000-0000-0000-000000000000'::uuid), slug)
      do update set title = excluded.title, blurb = excluded.blurb, minutes = excluded.minutes, body = excluded.body, reviewed = excluded.reviewed, updated_at = now();
    n_courses := n_courses + 1;
  end loop;

  for t in select * from jsonb_array_elements(case jsonb_typeof(b->'training') when 'array' then b->'training' else '[]' end) loop
    if exists (select 1 from training.results where source = 'consultant:' || (t->>'id')) then n_skip := n_skip + 1; continue; end if;
    select id into v_course from training.courses
     where (org_id is null and slug = t->>'moduleId') or (org_id = p_org and body->>'consultant_id' = t->>'moduleId')
     order by org_id nulls last limit 1;
    if v_course is null then nocourse := nocourse || to_jsonb(t->>'moduleId'); continue; end if;
    select l.person_id into v_person from public.person_logins l join public.people p on p.id = l.person_id
     where l.external_id = t->>'userId' and p.org_id = p_org limit 1;
    if v_person is null then
      select email into v_email from auth.users where id::text = t->>'userId';
      select id into v_person from public.people where org_id = p_org and lower(email) = lower(v_email) limit 1;
    end if;
    if v_person is null then
      select id into v_person from public.people where org_id = p_org and full_name ilike (t->>'staffName') limit 1;
    end if;
    if v_person is null then
      if not unmatched @> to_jsonb(t->>'staffName') then unmatched := unmatched || to_jsonb(t->>'staffName'); end if;
      continue;
    end if;
    insert into training.results (org_id, person_id, course_id, kind, passed, score, out_of, answers, note, by_user, source, at)
    values (p_org, v_person, v_course, 'quiz', coalesce((t->>'passed')::boolean, false), (t->>'score')::int, (t->>'total')::int,
      t->'answers', 'Taken in Hangr Consultant', nullif(t->>'userId', '')::uuid, 'consultant:' || (t->>'id'),
      to_timestamp((t->>'completedAt')::bigint / 1000.0));
    n_res := n_res + 1;
  end loop;
  return jsonb_build_object('courses', n_courses, 'results', n_res, 'already_in', n_skip, 'unmatched_people', unmatched, 'unknown_courses', nocourse);
end $$;
revoke all on function training.import_consultant(uuid, uuid) from public, anon, authenticated;
