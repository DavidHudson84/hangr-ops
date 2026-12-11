-- 0103 Hangr Marketing: SEO blog builder (11 Dec 2026; AIOS plans/2026-12-11-hangr-marketing.md, "Blog builder").
-- Per brand: a blog profile (services, suburbs, audience, site pages for internal links), a keyword list
-- (services x suburbs, the SEO audit, client ideas, later Search Console), and every post ever written or
-- imported from the brand's site, so a new post is checked against all of them (and every other brand's) for
-- sameness. Claude drafts in Edge Function mkt-blog; the SEO check is supabase/functions/mkt-blog/check.js,
-- shared with the browser. Posts go to the client as ordinary 'blog' approval items.
-- David's decisions (11 Dec 2026): WordPress sites are export only (no WordPress login in Hangr); posts never
-- quote prices; Claude suggests topics and Hangr picks; clients can suggest ideas (suburbs, services, community
-- events); on a site Hangr builds a post goes live at its date and makes its own social and Google posts.

-- 1. Blog profile, one per brand
create table if not exists public.mkt_blog_profiles (
  brand_id uuid primary key references public.mkt_brands(id) on delete cascade,
  org_id uuid not null references public.orgs(id) on delete cascade,
  site_url text,                                 -- e.g. https://drdrapes.com.au
  publish_mode text not null default 'export' check (publish_mode in ('export','hangr_site')),
  post_url_pattern text,                         -- '{site}/{slug}/' (WordPress) or '{site}/blog/{slug}/'
  services jsonb not null default '[]',          -- [{name, notes, url}]  (no prices, by David's rule)
  suburbs text[] not null default '{}',          -- served, most important first
  home_suburbs text[] not null default '{}',     -- where the stores are
  audience text, strengths text, avoid text, cta text,
  site_pages jsonb not null default '[]',        -- [{url, title, type: service|area|page|post}] for internal links
  pages_refreshed_at timestamptz,
  gsc_queries jsonb not null default '[]',       -- slot for Search Console queries once connected
  social_channels text[] not null default '{facebook,instagram,google}',
  social_on_publish boolean not null default true,
  updated_at timestamptz not null default now());
alter table public.mkt_blog_profiles enable row level security;
create policy mkt_blog_profiles_work on public.mkt_blog_profiles for all
  using (org_id = any ((select app.workroom_org_ids())::uuid[])) with check (org_id = any ((select app.workroom_org_ids())::uuid[]));

-- 2. Keywords. "Used" isn't stored: a keyword is used while a live (not cancelled) post targets it.
create table if not exists public.mkt_blog_keywords (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  brand_id uuid not null references public.mkt_brands(id) on delete cascade,
  keyword text not null,
  kind text not null default 'manual' check (kind in ('service_suburb','service','question','audit','gsc','client','manual')),
  priority int not null default 2 check (priority between 1 and 3),   -- 1 high, 3 low
  skip boolean not null default false,
  note text,
  created_at timestamptz not null default now(),
  constraint mkt_blog_keywords_lower check (keyword = lower(trim(keyword))),   -- kept lower case so upserts can match
  constraint mkt_blog_keywords_u unique (brand_id, keyword));
alter table public.mkt_blog_keywords enable row level security;
create policy mkt_blog_keywords_work on public.mkt_blog_keywords for all
  using (org_id = any ((select app.workroom_org_ids())::uuid[])) with check (org_id = any ((select app.workroom_org_ids())::uuid[]));

-- 3. Ideas: from the client (suburbs, services, community events...), Claude's suggestions, or Hangr
create table if not exists public.mkt_blog_ideas (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  brand_id uuid references public.mkt_brands(id) on delete set null,
  kind text not null default 'other' check (kind in ('suburb','service','event','question','news','other')),
  idea text not null,
  keyword text, angle text, why text,
  source text not null default 'client' check (source in ('client','claude','hangr')),
  status text not null default 'new' check (status in ('new','used','declined')),
  post_id uuid,
  hangr_note text,
  created_by uuid default auth.uid(), created_by_email text default (auth.jwt() ->> 'email'),
  created_at timestamptz not null default now());
create index if not exists mkt_blog_ideas_org on public.mkt_blog_ideas (org_id, status, created_at desc);
alter table public.mkt_blog_ideas enable row level security;
create policy mkt_blog_ideas_client_read on public.mkt_blog_ideas for select
  using (source = 'client' and org_id = any ((select app.mkt_client_org_ids())::uuid[]));
create policy mkt_blog_ideas_work on public.mkt_blog_ideas for all
  using (org_id = any ((select app.workroom_org_ids())::uuid[])) with check (org_id = any ((select app.workroom_org_ids())::uuid[]));

-- 4. Posts (ours, and the brand's earlier posts imported from its site for the sameness check)
create table if not exists public.mkt_blog_posts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  brand_id uuid not null references public.mkt_brands(id) on delete cascade,
  source text not null default 'claude' check (source in ('claude','manual','site')),
  status text not null default 'draft' check (status in ('draft','awaiting','changes','approved','exported','scheduled','published','cancelled','imported')),
  title text not null default '',                -- also the H1
  meta_description text, slug text,
  target_keyword text, related_keywords text[] not null default '{}', suburbs text[] not null default '{}',
  body_md text not null default '',              -- ## / ### / paragraphs / - lists / **bold** / [text](url)
  faq jsonb not null default '[]',               -- [{q, a}]
  cta text,
  social_caption text, google_caption text,
  media jsonb not null default '[]',             -- hero picture [{path, name, type}] in the marketing bucket
  seo_check jsonb, similarity jsonb,
  topic_brief text, idea_id uuid references public.mkt_blog_ideas(id) on delete set null,
  item_id uuid references public.mkt_items(id) on delete set null,
  client_note text,
  publish_at timestamptz,                        -- go-live (Hangr sites) or planned date (export)
  url text, published_at timestamptz, exported_at timestamptz,
  social_made_at timestamptz,
  attempts int not null default 1, cost_usd numeric(10,4),
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create index if not exists mkt_blog_posts_brand on public.mkt_blog_posts (brand_id, status, created_at desc);
create index if not exists mkt_blog_posts_org on public.mkt_blog_posts (org_id, created_at desc);
alter table public.mkt_blog_posts enable row level security;
create policy mkt_blog_posts_work on public.mkt_blog_posts for all
  using (org_id = any ((select app.workroom_org_ids())::uuid[])) with check (org_id = any ((select app.workroom_org_ids())::uuid[]));
alter table public.mkt_blog_ideas drop constraint if exists mkt_blog_ideas_post_fk;
alter table public.mkt_blog_ideas add constraint mkt_blog_ideas_post_fk foreign key (post_id) references public.mkt_blog_posts(id) on delete set null;

-- keywords with how many live posts target them
create or replace view public.v_mkt_blog_keywords with (security_invoker = true) as
  select k.*, coalesce(u.n, 0) as posts, u.last_title
    from mkt_blog_keywords k
    left join lateral (select count(*) n, (array_agg(p.title order by p.created_at desc))[1] last_title
                         from mkt_blog_posts p
                        where p.brand_id = k.brand_id and p.status <> 'cancelled'
                          and lower(p.target_keyword) = lower(k.keyword)) u on true;

-- 5. A client suggests a blog idea (any login that may send us photos & news)
create or replace function public.mkt_blog_suggest(p_org uuid, p_kind text, p_idea text, p_brand uuid default null) returns uuid
language plpgsql security definer set search_path = public, app as $$
declare v uuid;
begin
  if not (p_org = any (app.mkt_actor_org_ids()) or p_org = any (app.workroom_org_ids())) then raise exception 'not allowed'; end if;
  if coalesce(trim(p_idea), '') = '' then raise exception 'Write the idea first'; end if;
  if p_brand is not null and not exists (select 1 from mkt_brands where id = p_brand and org_id = p_org) then p_brand := null; end if;
  insert into mkt_blog_ideas (org_id, brand_id, kind, idea, source)
  values (p_org, p_brand, case when p_kind in ('suburb','service','event','question','news','other') then p_kind else 'other' end,
          left(trim(p_idea), 2000), case when p_org = any (app.mkt_actor_org_ids()) and not app.is_marketer() then 'client' else 'hangr' end)
  returning id into v;
  return v;
end $$;

-- the client's brands, for the ideas form (names only)
create or replace function public.mkt_client_brands(p_org uuid) returns jsonb
language sql stable security definer set search_path = public, app as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name), '[]')
    from mkt_brands where org_id = p_org and active and p_org = any (app.mkt_client_org_ids()) $$;

-- 6. Social and Google posts made from a blog post: two approved posts in the social calendar (Facebook /
-- Instagram, and Google), so they export to SocialPilot with the month. The client approved the captions
-- with the blog post, so they don't need a second approval.
create or replace function app.mkt_blog_social(p_post uuid, p_at timestamptz) returns int
language plpgsql security definer set search_path = public, app as $$
declare b record; pr record; v_url text; n int := 0; v_ch text[];
begin
  select * into b from mkt_blog_posts where id = p_post;
  if b.id is null or b.social_made_at is not null then return 0; end if;
  select * into pr from mkt_blog_profiles where brand_id = b.brand_id;
  if pr.brand_id is not null and not pr.social_on_publish then return 0; end if;
  v_url := coalesce(b.url, replace(replace(coalesce(pr.post_url_pattern, '{site}/{slug}/'), '{site}', rtrim(coalesce(pr.site_url, ''), '/')), '{slug}', coalesce(b.slug, '')));
  v_ch := coalesce(pr.social_channels, '{facebook,instagram,google}');
  if coalesce(b.social_caption, '') <> '' and (v_ch && '{facebook,instagram,linkedin}') then
    insert into mkt_social_posts (org_id, brand_id, post_at, topic, caption, channels, image_idea, media, status, source, created_by)
    values (b.org_id, b.brand_id, p_at, 'news', b.social_caption || E'\n\nRead more: ' || v_url,
            array(select unnest(v_ch) intersect select unnest('{facebook,instagram,linkedin}'::text[])),
            'blog: ' || b.title, b.media, 'approved', 'claude', auth.uid());
    n := n + 1;
  end if;
  if coalesce(b.google_caption, '') <> '' and 'google' = any (v_ch) then
    insert into mkt_social_posts (org_id, brand_id, post_at, topic, caption, channels, image_idea, media, status, source, created_by)
    values (b.org_id, b.brand_id, p_at + interval '2 hours', 'news', left(b.google_caption || E'\n\n' || v_url, 1500), '{google}',
            'blog: ' || b.title, b.media, 'approved', 'claude', auth.uid());
    n := n + 1;
  end if;
  update mkt_blog_posts set social_made_at = now() where id = p_post;
  return n;
end $$;

-- 7. Client decisions flow back to the post. On a Hangr-built site an approved post is scheduled to go live
-- at publish_at and its social posts are made; on an export site it waits for Hangr to export it.
create or replace function app.mkt_item_to_blog() returns trigger
language plpgsql security definer set search_path = public, app as $$
declare b record; v_mode text;
begin
  if new.kind <> 'blog' or new.status is not distinct from old.status then return new; end if;
  select * into b from mkt_blog_posts where item_id = new.id;
  if b.id is null then return new; end if;
  select publish_mode into v_mode from mkt_blog_profiles where brand_id = b.brand_id;
  if new.status = 'approved' and coalesce(v_mode, 'export') = 'hangr_site' then
    update mkt_blog_posts set status = 'scheduled', client_note = new.client_note,
           publish_at = coalesce(publish_at, now()), updated_at = now() where id = b.id;
    perform app.mkt_blog_social(b.id, greatest(coalesce(b.publish_at, now()), now()) + interval '30 minutes');
    update mkt_items set status = 'scheduled' where id = new.id and status = 'approved';
  elsif new.status in ('awaiting','approved','changes','cancelled') and b.status in ('awaiting','approved','changes') then
    update mkt_blog_posts set status = new.status, client_note = new.client_note, updated_at = now() where id = b.id;
  end if;
  return new;
end $$;
drop trigger if exists mkt_item_to_blog on public.mkt_items;
create trigger mkt_item_to_blog after update of status on public.mkt_items for each row execute function app.mkt_item_to_blog();

-- 8. Send posts to the client to approve (one approval item each; straight to approved with standing approval)
create or replace function public.mkt_blog_send(p_org uuid, p_ids uuid[]) returns int
language plpgsql security definer set search_path = public, app as $$
declare v_standing boolean; r record; v_item uuid; v_body text; n int := 0; v_status text;  -- v_status: what standing approval makes it
begin
  if not (p_org = any (app.workroom_org_ids())) then raise exception 'not allowed'; end if;
  select coalesce(standing_approval, false) into v_standing from mkt_settings where org_id = p_org;
  v_status := case when coalesce(v_standing, false) then 'approved' else 'awaiting' end;
  for r in select p.*, b.name brand_name from mkt_blog_posts p join mkt_brands b on b.id = p.brand_id
            where p.org_id = p_org and p.id = any (p_ids) and p.status in ('draft','changes') order by p.created_at loop
    if coalesce(r.seo_check ->> 'fails', '0')::int > 0 then raise exception '"%" still fails the SEO check. Fix it first.', r.title; end if;
    v_body := 'Title: ' || r.title || E'\nGoogle description: ' || coalesce(r.meta_description, '') ||
      E'\nWeb address: /' || coalesce(r.slug, '') || E'/\n\n' || r.body_md ||
      case when jsonb_array_length(r.faq) > 0 then E'\n\nQuestions people ask\n' ||
        (select string_agg('Q: ' || (f ->> 'q') || E'\nA: ' || (f ->> 'a'), E'\n\n') from jsonb_array_elements(r.faq) f) else '' end ||
      case when coalesce(r.social_caption, '') <> '' then E'\n\n---\nFacebook / Instagram post to go with it:\n' || r.social_caption else '' end ||
      case when coalesce(r.google_caption, '') <> '' then E'\n\nGoogle post to go with it:\n' || r.google_caption else '' end;
    -- the post is 'awaiting' with its item before the item is approved, so the trigger can follow it
    update mkt_blog_posts set status = 'awaiting', client_note = null, updated_at = now() where id = r.id;
    if r.item_id is not null and exists (select 1 from mkt_items where id = r.item_id) then
      update mkt_items set title = 'Blog · ' || r.title, body = v_body, media = r.media, due_at = r.publish_at,
             status = 'awaiting', client_note = null, updated_at = now() where id = r.item_id;
      v_item := r.item_id;
    else
      insert into mkt_items (org_id, kind, title, body, media, channels, due_at, status)
      values (p_org, 'blog', 'Blog · ' || r.title, v_body, r.media, array[r.brand_name], r.publish_at, 'awaiting')
      returning id into v_item;
      update mkt_blog_posts set item_id = v_item where id = r.id;
    end if;
    if v_status = 'approved' then update mkt_items set status = 'approved', updated_at = now() where id = v_item; end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- 9. Export sites: Hangr pastes the post into WordPress, then records it as live; that makes the social posts
create or replace function public.mkt_blog_mark_live(p_post uuid, p_url text, p_social_at timestamptz default null) returns int
language plpgsql security definer set search_path = public, app as $$
declare b record; n int := 0;
begin
  select * into b from mkt_blog_posts where id = p_post;
  if b.id is null or not (b.org_id = any (app.workroom_org_ids())) then raise exception 'not allowed'; end if;
  if b.status not in ('approved','exported','published') then raise exception 'Only an approved post can be marked live'; end if;
  if coalesce(trim(p_url), '') !~ '^https?://' then raise exception 'Paste the post''s web address'; end if;
  update mkt_blog_posts set status = 'published', url = trim(p_url), published_at = coalesce(published_at, now()), updated_at = now() where id = p_post;
  if p_social_at is not null then n := app.mkt_blog_social(p_post, p_social_at); end if;
  update mkt_items set status = 'done', updated_at = now() where id = b.item_id and status in ('approved','scheduled');
  return n;
end $$;

-- 10. Hangr-built sites read their live posts here (public: only what is already published on the site)
create or replace function public.mkt_blog_public(p_brand uuid) returns jsonb
language sql stable security definer set search_path = public, app as $$
  select coalesce(jsonb_agg(jsonb_build_object('title', p.title, 'slug', p.slug, 'description', p.meta_description,
           'body_md', p.body_md, 'faq', p.faq, 'keyword', p.target_keyword, 'published', coalesce(p.published_at, p.publish_at))
           order by coalesce(p.published_at, p.publish_at) desc), '[]')
    from mkt_blog_posts p join mkt_blog_profiles pr on pr.brand_id = p.brand_id and pr.publish_mode = 'hangr_site'
   where p.brand_id = p_brand and p.status in ('scheduled','published') and coalesce(p.publish_at, p.published_at) <= now() $$;

revoke execute on function public.mkt_blog_suggest(uuid, text, text, uuid), public.mkt_client_brands(uuid),
  public.mkt_blog_send(uuid, uuid[]), public.mkt_blog_mark_live(uuid, text, timestamptz) from public, anon;
grant execute on function public.mkt_blog_suggest(uuid, text, text, uuid), public.mkt_client_brands(uuid),
  public.mkt_blog_send(uuid, uuid[]), public.mkt_blog_mark_live(uuid, text, timestamptz) to authenticated;
grant execute on function public.mkt_blog_public(uuid) to anon, authenticated;
revoke execute on function app.mkt_item_to_blog(), app.mkt_blog_social(uuid, timestamptz) from public, anon, authenticated;
grant select on public.v_mkt_blog_keywords to authenticated;
