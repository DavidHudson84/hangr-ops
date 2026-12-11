-- 0107 Hangr Marketing: infographic builder (11 Dec 2026; AIOS plans/2026-12-11-hangr-marketing.md, "Infographics").
-- Workroom > Infographics (infographic.js). Claude Opus 5.5 writes the words and facts (Edge Function mkt-infographic)
-- from the brand kit, the blog profile's service notes and the brand's own website pages, plus well-established care
-- knowledge (David, 11 Dec 2026). Every fact carries its source; general-knowledge facts must be ticked as checked by
-- Hangr before the infographic can go to the client. Never prices (David's rule).
-- Layouts live in design/templates.js (info-square, info-portrait, info-a4, info-blog). Rendering reuses the design
-- pipeline: one mkt_designs row per size (mkt_designs.infographic_id), rendered by the hangr-workers design.yml Action.
create table if not exists public.mkt_infographics (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  brand_id uuid not null references public.mkt_brands(id) on delete cascade,
  service text,                                   -- from mkt_blog_profiles.services[].name
  topic text not null default '',
  layout text not null default 'steps' check (layout in ('steps','tips','dos_donts','schedule','care_symbols','before_after')),
  content jsonb not null default '{}',            -- title, subtitle, intro, items[], dos[], donts[], footer, cta, labels
  photos jsonb not null default '{}',             -- {photo, photo2} paths in the marketing bucket (before / after)
  sources jsonb not null default '[]',            -- [{claim, source: website|brand|service_notes|general, url, ok}]
  checks jsonb not null default '[]',             -- warnings from the last write: prices, numbers not in the sources
  caption text,                                   -- social caption to go with it
  alt_text text,                                  -- for blogs and accessibility
  notes text,                                     -- what Hangr asked for
  status text not null default 'draft' check (status in ('draft','checked','sent','archived')),
  cost_usd numeric(10,4),
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create index if not exists mkt_infographics_org on public.mkt_infographics (org_id, created_at desc);
alter table public.mkt_infographics enable row level security;
create policy mkt_infographics_work on public.mkt_infographics for all
  using (org_id = any ((select app.workroom_org_ids())::uuid[])) with check (org_id = any ((select app.workroom_org_ids())::uuid[]));

alter table public.mkt_designs add column if not exists infographic_id uuid references public.mkt_infographics(id) on delete cascade;
create index if not exists mkt_designs_infographic on public.mkt_designs (infographic_id) where infographic_id is not null;

-- Queue the chosen sizes for rendering: one design per size, reused on a re-render so links on posts stay put.
create or replace function public.mkt_infographic_render(p_id uuid, p_sizes text[])
returns int language plpgsql volatile security definer set search_path = public, app as $$
declare g mkt_infographics; s text; n int := 0; v_fields jsonb; v_id uuid;
begin
  select * into g from mkt_infographics where id = p_id;
  if g.id is null or not (g.org_id = any ((select app.workroom_org_ids())::uuid[])) then raise exception 'not allowed'; end if;
  v_fields := g.content || jsonb_build_object('layout', g.layout, 'photo', coalesce(g.photos->>'photo', ''), 'photo2', coalesce(g.photos->>'photo2', ''));
  foreach s in array p_sizes loop
    if s not in ('info-square','info-portrait','info-a4','info-blog') then continue; end if;
    select id into v_id from mkt_designs where infographic_id = g.id and template = s limit 1;
    if v_id is null then
      insert into mkt_designs (org_id, brand_id, template, title, fields, status, queued_at, infographic_id)
      values (g.org_id, g.brand_id, s, coalesce(nullif(g.content->>'title', ''), g.topic), v_fields, 'queued', now(), g.id);
    else
      update mkt_designs set fields = v_fields, title = coalesce(nullif(g.content->>'title', ''), g.topic), status = 'queued',
             queued_at = now(), error = null, updated_at = now()
       where id = v_id;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.mkt_infographic_render(uuid, text[]) from public, anon;
grant execute on function public.mkt_infographic_render(uuid, text[]) to authenticated;
