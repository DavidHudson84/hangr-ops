-- 0106 Hangr Marketing: reels and short videos (11 Dec 2026; AIOS plans/2026-12-11-hangr-marketing.md).
-- Workroom > Reels: Claude (Edge Function mkt-video) writes a 15-60 second script in the brand's voice from a service,
-- a blog post, the client's photos and news, or an idea. The video is built from the client's own photos and clips
-- (plus any Canva AI clips Hangr drops in by hand) with branded title cards, burned-in subtitles, an Australian
-- voiceover and optional royalty-free music. hangr-workers video/render.py renders it on GitHub Actions (video.yml)
-- as vertical 9:16 and square MP4s into the private marketing bucket at <org>/videos/<id>/.
-- A finished video becomes a social post (mkt_social_posts) and, when sent, an ordinary approval item (mkt_items).
-- David's choices (11 Dec 2026): free edge-tts William voice now, licensed Azure copy of it before client videos go out;
-- own photos only, Canva AI clips added by hand; small Pixabay music library; render on GitHub Actions.

create table if not exists public.mkt_videos (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  brand_id uuid not null references public.mkt_brands(id) on delete cascade,
  title text,
  source_kind text not null default 'idea' check (source_kind in ('service','blog','drop','idea')),
  source_ref text,                              -- blog post id, drop id or service name
  brief text,                                   -- the idea, or Hangr's notes for Claude
  seconds int not null default 30 check (seconds between 15 and 60),
  formats text[] not null default '{vertical,square}',
  voice text not null default 'en-AU-WilliamMultilingualNeural',  -- '' = no voiceover
  music text,                                   -- track key in hangr-workers video/music, null = none
  media jsonb not null default '[]',            -- [{path, name, type, note}] photos and clips in the marketing bucket
  script jsonb,                                 -- {scenes:[{say, on_screen, visual}], caption, hashtags[]}
  status text not null default 'draft' check (status in ('draft','queued','rendering','done','failed')),
  files jsonb not null default '[]',            -- [{path, name, type, format, size, seconds}]
  error text,
  render_log text,
  social_post_id uuid references public.mkt_social_posts(id) on delete set null,
  cost_usd numeric(10,4) not null default 0,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  queued_at timestamptz, rendered_at timestamptz);
create index if not exists mkt_videos_org on public.mkt_videos (org_id, created_at desc);
create index if not exists mkt_videos_queue on public.mkt_videos (status) where status in ('queued','rendering');
alter table public.mkt_videos enable row level security;
create policy mkt_videos_work on public.mkt_videos for all
  using (org_id = any ((select app.workroom_org_ids())::uuid[])) with check (org_id = any ((select app.workroom_org_ids())::uuid[]));

-- renderer (hangr-workers, worker key, through the mkt-video function): take up to 4 jobs.
-- A job stuck in 'rendering' for 40 minutes is handed out again.
create or replace function public.mkt_video_jobs(p_key text)
returns jsonb language plpgsql volatile security definer set search_path = public, app as $$
declare v jsonb;
begin
  if not app.worker_ok(p_key) then raise exception 'worker key not valid'; end if;
  with j as (
    select d.id from mkt_videos d
     where d.status = 'queued' or (d.status = 'rendering' and d.updated_at < now() - interval '40 minutes')
     order by d.queued_at nulls last limit 4 for update skip locked),
  u as (update mkt_videos d set status = 'rendering', updated_at = now(), error = null from j where d.id = j.id returning d.*)
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'org_id', u.org_id, 'title', u.title, 'seconds', u.seconds,
           'formats', u.formats, 'voice', u.voice, 'music', u.music, 'media', u.media, 'script', u.script,
           'brand', to_jsonb(b) - 'notes' - 'created_at' - 'updated_at' - 'logo' - 'logo_inverse')), '[]')
    into v from u join mkt_brands b on b.id = u.brand_id;
  return v;
end $$;

create or replace function public.mkt_video_done(p_key text, p_id uuid, p_files jsonb, p_error text default null, p_log text default null)
returns void language plpgsql volatile security definer set search_path = public, app as $$
begin
  if not app.worker_ok(p_key) then raise exception 'worker key not valid'; end if;
  update mkt_videos set status = case when p_error is null then 'done' else 'failed' end,
         files = case when p_error is null then coalesce(p_files, '[]') else files end,
         error = p_error, render_log = left(p_log, 20000),
         rendered_at = case when p_error is null then now() else rendered_at end, updated_at = now()
   where id = p_id and status = 'rendering';
end $$;
revoke all on function public.mkt_video_jobs(text) from public, anon, authenticated;
revoke all on function public.mkt_video_done(text, uuid, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.mkt_video_jobs(text) to service_role;
grant execute on function public.mkt_video_done(text, uuid, jsonb, text, text) to service_role;

-- how many videos are waiting (video.yml skips installing ffmpeg when none)
create or replace function public.mkt_video_queued(p_key text) returns int
language plpgsql stable security definer set search_path = public, app as $$
begin
  if not app.worker_ok(p_key) then raise exception 'worker key not valid'; end if;
  return (select count(*) from mkt_videos where status = 'queued' or (status = 'rendering' and updated_at < now() - interval '40 minutes'));
end $$;
revoke all on function public.mkt_video_queued(text) from public;
grant execute on function public.mkt_video_queued(text) to anon, authenticated, service_role;

-- a finished video onto the social calendar: makes (or updates) its draft post with the vertical MP4, the caption and
-- hashtags; with p_send it also goes to the client to approve through mkt_social_send (approval item, standing approval).
create or replace function public.mkt_video_to_social(p_id uuid, p_post_at timestamptz, p_channels text[], p_send boolean default false)
returns uuid language plpgsql security definer set search_path = public, app as $$
declare v mkt_videos; v_post uuid; v_media jsonb; v_cap text;
begin
  select * into v from mkt_videos where id = p_id;
  if v.id is null or not (v.org_id = any (app.workroom_org_ids())) then raise exception 'not allowed'; end if;
  if v.status <> 'done' then raise exception 'render the video first'; end if;
  select coalesce(jsonb_agg(f), '[]') into v_media from (
    select f from jsonb_array_elements(v.files) f where f->>'type' = 'video/mp4'
     order by case f->>'format' when 'vertical' then 0 when 'square' then 1 else 2 end limit 1) x;
  if v_media = '[]'::jsonb then raise exception 'no MP4 on this video'; end if;
  v_cap := trim(coalesce(v.script->>'caption', '') || coalesce(e'\n\n' || nullif((select string_agg(h, ' ') from jsonb_array_elements_text(coalesce(v.script->'hashtags', '[]')) h), ''), ''));
  v_post := v.social_post_id;
  if v_post is not null and exists (select 1 from mkt_social_posts where id = v_post and status in ('draft','changes')) then
    update mkt_social_posts set post_at = p_post_at, channels = p_channels, caption = v_cap, media = v_media, updated_at = now() where id = v_post;
  else
    insert into mkt_social_posts (org_id, brand_id, post_at, topic, caption, channels, image_idea, media, status, source)
    values (v.org_id, v.brand_id, p_post_at, 'video', v_cap, p_channels, 'Reel: ' || coalesce(v.title, ''), v_media, 'draft', 'manual')
    returning id into v_post;
    update mkt_videos set social_post_id = v_post, updated_at = now() where id = p_id;
  end if;
  if p_send then perform public.mkt_social_send(v.org_id, array[v_post]); end if;
  return v_post;
end $$;
revoke execute on function public.mkt_video_to_social(uuid, timestamptz, text[], boolean) from public, anon;
grant execute on function public.mkt_video_to_social(uuid, timestamptz, text[], boolean) to authenticated;
