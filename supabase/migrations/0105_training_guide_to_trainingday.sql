-- 0105: a guide published to Ops Training also appears in TrainingDay (11 Dec 2026).
-- training_guide_put (loader key) now copies the guide into training.courses as kind 'guide', linked by
-- body.ops_guide_id, so TrainingDay shows it with the same pictures (same bucket path org/slug/file) and the
-- same draft/live status. Re-publishing updates the copy and bumps its version. The Route guide was linked by
-- hand in 0086-0089 the same way.

create or replace function public.training_guide_put(p_key text, p_org uuid, p_guide jsonb)
returns uuid language plpgsql security definer set search_path to 'public', 'app' as $$
declare v_id uuid; v_body jsonb; v_course uuid;
begin
  perform app.check_upload(p_org, p_key);
  insert into training_guides (org_id, slug, title, summary, area, audience, minutes, author, body, status, sort, updated_at)
  values (p_org, p_guide->>'slug', p_guide->>'title', p_guide->>'summary', coalesce(p_guide->>'area', 'General'),
          coalesce(array(select jsonb_array_elements_text(p_guide->'audience')), '{}'), (p_guide->>'minutes')::int,
          p_guide->>'author', p_guide->'body', coalesce(p_guide->>'status', 'draft'), coalesce((p_guide->>'sort')::int, 100), now())
  on conflict (org_id, slug) do update set title = excluded.title, summary = excluded.summary, area = excluded.area,
    audience = excluded.audience, minutes = excluded.minutes, author = excluded.author, body = excluded.body,
    status = excluded.status, sort = excluded.sort, updated_at = now()
  returning id into v_id;

  -- the TrainingDay copy
  v_body := coalesce(p_guide->'body', '{}'::jsonb)
            || jsonb_build_object('audience', coalesce(p_guide->'audience', '[]'::jsonb), 'ops_guide_id', v_id);
  select id into v_course from training.courses
   where org_id = p_org and kind = 'guide' and (body->>'ops_guide_id' = v_id::text or slug = p_guide->>'slug')
   order by (body->>'ops_guide_id' = v_id::text) desc nulls last limit 1;
  if v_course is null then
    insert into training.courses (org_id, slug, kind, title, blurb, area, minutes, body, status, source, sort, version, updated_at)
    values (p_org, p_guide->>'slug', 'guide', p_guide->>'title', p_guide->>'summary', coalesce(p_guide->>'area', 'General'),
            (p_guide->>'minutes')::int, v_body, coalesce(p_guide->>'status', 'draft'), 'Hangr Ops training guide',
            coalesce((p_guide->>'sort')::int, 100), 1, now());
  else
    update training.courses set slug = p_guide->>'slug', title = p_guide->>'title', blurb = p_guide->>'summary',
      area = coalesce(p_guide->>'area', 'General'), minutes = (p_guide->>'minutes')::int, body = v_body,
      status = coalesce(p_guide->>'status', 'draft'), version = coalesce(version, 1) + 1, updated_at = now()
     where id = v_course;
  end if;
  return v_id;
end $$;
