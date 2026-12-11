-- 0096 Hangr Marketing step 4: social content calendar (11 Dec 2026; AIOS plans/2026-12-11-hangr-marketing.md).
-- Hangr plans each client's month of posts in Workroom > Social, Claude writes the captions in the brand's voice
-- (Edge Function mkt-social), the client approves them as ordinary mkt_items, and the approved month is exported as
-- SocialPilot's bulk-upload CSV (caption, image links, date and time) and loaded by hand. Workroom only; the client
-- sees a post only once it is sent to them as an approval item.

create table if not exists public.mkt_social_posts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  brand_id uuid references public.mkt_brands(id) on delete set null,
  post_at timestamptz not null,
  topic text,                                   -- care tip, stain of the week, before/after, team, seasonal, offer, review, news
  caption text not null default '',
  channels text[] not null default '{facebook,instagram}',   -- facebook, instagram, google, linkedin
  image_idea text,                              -- what picture Claude suggested
  media jsonb not null default '[]',            -- [{path, name, type}] in the marketing bucket
  design_id uuid references public.mkt_designs(id) on delete set null,
  status text not null default 'draft' check (status in ('draft','awaiting','approved','changes','exported','posted','cancelled')),
  item_id uuid references public.mkt_items(id) on delete set null,
  client_note text,
  source text not null default 'manual' check (source in ('manual','claude')),
  exported_at timestamptz,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create index if not exists mkt_social_posts_org on public.mkt_social_posts (org_id, post_at);
alter table public.mkt_social_posts enable row level security;
create policy mkt_social_work on public.mkt_social_posts for all
  using (org_id = any ((select app.workroom_org_ids())::uuid[])) with check (org_id = any ((select app.workroom_org_ids())::uuid[]));

-- what each Claude call cost, per client
create table if not exists public.mkt_ai_log (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  user_id uuid, kind text not null, model text, input_tokens int, output_tokens int, cost_usd numeric(10,4),
  status text, created_at timestamptz not null default now());
alter table public.mkt_ai_log enable row level security;
create policy mkt_ai_log_read on public.mkt_ai_log for select using (org_id = any ((select app.workroom_org_ids())::uuid[]));

-- the client's decision on the approval item flows back to the post
create or replace function app.mkt_item_to_post() returns trigger
language plpgsql security definer set search_path = public, app as $$
begin
  if new.status is distinct from old.status and new.status in ('awaiting','approved','changes','cancelled') then
    update mkt_social_posts set status = new.status, client_note = new.client_note, updated_at = now()
     where item_id = new.id and status in ('awaiting','approved','changes');
  end if;
  return new;
end $$;
drop trigger if exists mkt_item_to_post on public.mkt_items;
create trigger mkt_item_to_post after update of status on public.mkt_items for each row execute function app.mkt_item_to_post();

-- send a client's draft posts (or chosen ones) to approve: one approval item per post.
-- With standing approval on, they go straight to approved.
create or replace function public.mkt_social_send(p_org uuid, p_ids uuid[]) returns int
language plpgsql security definer set search_path = public, app as $$
declare v_standing boolean; r record; v_item uuid; n int := 0;
begin
  if not (p_org = any (app.workroom_org_ids())) then raise exception 'not allowed'; end if;
  select coalesce(standing_approval, false) into v_standing from mkt_settings where org_id = p_org;
  for r in select * from mkt_social_posts where org_id = p_org and id = any (p_ids) and status in ('draft','changes') order by post_at loop
    if r.item_id is not null and exists (select 1 from mkt_items where id = r.item_id) then
      update mkt_items set body = r.caption, media = r.media, channels = r.channels, due_at = r.post_at,
             status = case when coalesce(v_standing, false) then 'approved' else 'awaiting' end, client_note = null, updated_at = now()
       where id = r.item_id;
      v_item := r.item_id;
    else
      insert into mkt_items (org_id, kind, title, body, media, channels, due_at, status)
      values (p_org, 'post', coalesce(nullif(r.topic, ''), 'Social post') || ' · ' || to_char(r.post_at at time zone 'Australia/Melbourne', 'Dy DD Mon'),
              r.caption, r.media, r.channels, r.post_at, case when coalesce(v_standing, false) then 'approved' else 'awaiting' end)
      returning id into v_item;
    end if;
    update mkt_social_posts set item_id = v_item, status = case when coalesce(v_standing, false) then 'approved' else 'awaiting' end,
           client_note = null, updated_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- after the CSV has been loaded into SocialPilot: mark the posts (and their approval items) as scheduled
create or replace function public.mkt_social_mark_exported(p_org uuid, p_ids uuid[]) returns int
language plpgsql security definer set search_path = public, app as $$
declare n int;
begin
  if not (p_org = any (app.workroom_org_ids())) then raise exception 'not allowed'; end if;
  update mkt_social_posts set status = 'exported', exported_at = now(), updated_at = now()
   where org_id = p_org and id = any (p_ids) and status in ('approved','exported');
  get diagnostics n = row_count;
  update mkt_items i set status = 'scheduled', updated_at = now() from mkt_social_posts p
   where p.item_id = i.id and p.id = any (p_ids) and p.org_id = p_org and i.status = 'approved';
  return n;
end $$;

revoke execute on function public.mkt_social_send(uuid, uuid[]), public.mkt_social_mark_exported(uuid, uuid[]) from public, anon;
grant execute on function public.mkt_social_send(uuid, uuid[]), public.mkt_social_mark_exported(uuid, uuid[]) to authenticated;
revoke execute on function app.mkt_item_to_post() from public, anon, authenticated;
