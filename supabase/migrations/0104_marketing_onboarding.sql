-- 0104 Hangr Marketing: new client onboarding (11 Dec 2026).
-- Workroom > New client creates the business, its stores, the marketing module, a brand, email and SMS settings in one
-- call (platform owner only); the owner's invite then goes through the admin-users function as usual.
-- mkt_onboarding() gives each client's setup checklist: most steps tick themselves from the real data, a few
-- (welcome call, social accounts, Canva, counter cards) are ticked by hand in mkt_onboarding_ticks.

create table if not exists public.mkt_onboarding_ticks (
  org_id uuid not null references public.orgs(id) on delete cascade,
  step text not null,
  done_at timestamptz not null default now(),
  done_by uuid,
  note text,
  primary key (org_id, step)
);
alter table public.mkt_onboarding_ticks enable row level security;
drop policy if exists mkt_onboarding_ticks_read on public.mkt_onboarding_ticks;
create policy mkt_onboarding_ticks_read on public.mkt_onboarding_ticks for select using (org_id = any ((select app.workroom_org_ids())::uuid[]));

create or replace function public.mkt_client_create(p jsonb) returns uuid
language plpgsql security definer set search_path = public, app as $$
declare
  o uuid; b uuid; nm text := btrim(coalesce(p->>'name', '')); sl text := lower(btrim(coalesce(p->>'slug', '')));
  s jsonb; i int := 0; v_code text; base text;
begin
  if not is_platform_admin() then raise exception 'Only the platform owner can add a client.'; end if;
  if length(nm) < 2 then raise exception 'Give the business a name.'; end if;
  if sl !~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$' then raise exception 'The short name needs 3-40 letters, numbers or dashes, e.g. main-st-cleaners.'; end if;
  if sl in ('demo', 'admin', 'join', 'u', 'email', 'design', 'video', 'login', 'app', 'api') then raise exception 'That short name is taken by the site. Pick another.'; end if;
  if exists (select 1 from orgs where slug = sl) then raise exception 'Another business already uses the short name %.', sl; end if;
  if jsonb_array_length(coalesce(p->'stores', '[]')) = 0 then raise exception 'Add at least one store.'; end if;

  insert into orgs (slug, name, timezone) values (sl, nm, coalesce(nullif(p->>'timezone', ''), 'Australia/Melbourne')) returning id into o;

  for s in select * from jsonb_array_elements(p->'stores') loop
    i := i + 1;
    continue when btrim(coalesce(s->>'name', '')) = '';
    base := upper(left(regexp_replace(s->>'name', '[^A-Za-z]', '', 'g'), 3));
    if base = '' then base := 'ST'; end if;
    v_code := base;
    while exists (select 1 from stores where org_id = o and stores.code = v_code) loop v_code := base || i; i := i + 1; end loop;
    insert into stores (org_id, code, name, channel, active, in_group, sort, google_review_url)
    values (o, v_code, btrim(s->>'name'), 'retail', true, true, i * 10, nullif(btrim(coalesce(s->>'review_url', '')), ''));
  end loop;

  insert into org_modules (org_id, module, level, active, client_view, note)
  values (o, 'ops', null, true, true, 'added with Hangr Marketing'),
         (o, 'marketing', nullif(p->>'level', ''), true, true, nullif(p->>'note', ''));

  insert into mkt_brands (org_id, name, website, phone, email, reply_to, active)
  values (o, nm, nullif(p->>'website', ''), nullif(p->>'phone', ''), nullif(lower(p->>'email'), ''), nullif(lower(p->>'reply_to'), ''), true)
  returning id into b;

  insert into mkt_settings (org_id, standing_approval, contact_name, contact_email, report_to)
  values (o, false, nullif(p->>'owner_name', ''), nullif(lower(p->>'owner_email'), ''), array_remove(array[nullif(lower(p->>'owner_email'), '')], null))
  on conflict (org_id) do nothing;

  insert into email_settings (org_id, mode, from_local, reply_to, footer)
  values (o, 'off', 'news', nullif(lower(coalesce(p->>'reply_to', p->>'email')), ''),
          concat_ws(' · ', nm, nullif(p->>'phone', ''), nullif(regexp_replace(coalesce(p->>'website', ''), '^https?://(www\.)?|/$', '', 'g'), '')))
  on conflict (org_id) do nothing;

  -- SMS settings copied from MDC's proven defaults, sending OFF
  insert into sms_settings (org_id, mode, cost_per_sms, quiet_start, quiet_end, days_off, marketing_cap_per_month, flow_pause_days, control_pct,
                            referral_credit, service_repeat_days, attribution_days, offer_wave_days, marketing_min_visits, marketing_new_days,
                            review_per_store_week, review_weekday, footer)
  select o, 'off', cost_per_sms, quiet_start, quiet_end, days_off, marketing_cap_per_month, flow_pause_days, control_pct,
         referral_credit, service_repeat_days, attribution_days, offer_wave_days, marketing_min_visits, marketing_new_days,
         review_per_store_week, review_weekday, 'Reply STOP to opt out'
    from sms_settings where org_id = (select id from orgs where slug = 'master')
  on conflict (org_id) do nothing;

  if nullif(p->>'website', '') is not null then
    insert into mkt_sites (org_id, url, label, audit, requested_at, active)
    values (o, p->>'website', nm, true, now(), true);
  end if;
  return o;
end $$;

create or replace function public.mkt_onboarding(p_org uuid default null) returns jsonb
language sql stable security definer set search_path = public, app as $$
  select coalesce(jsonb_agg(x order by x->>'name'), '[]') from (
    select jsonb_build_object('org_id', o.id, 'name', o.name, 'slug', o.slug, 'level', om.level, 'created_at', o.created_at,
      'steps', jsonb_build_array(
        jsonb_build_object('key', 'owner', 'auto', true, 'label', 'Owner has signed in',
          'done', exists (select 1 from memberships m where m.org_id = o.id and m.role = 'org_admin' and m.user_id not in (select user_id from platform_admins)),
          'detail', (select 'Invite waiting: ' || string_agg(i.email, ', ') from invites i where i.org_id = o.id and i.used_at is null)),
        jsonb_build_object('key', 'welcome', 'auto', false, 'label', 'Welcome call done (goals, offers, what they don''t want sent)',
          'done', exists (select 1 from mkt_onboarding_ticks t where t.org_id = o.id and t.step = 'welcome')),
        jsonb_build_object('key', 'brand', 'auto', true, 'label', 'Brand kit: logo and colours',
          'done', exists (select 1 from mkt_brands b where b.org_id = o.id and b.active and b.logo is not null and b.colours ? 'primary'), 'href', '#/work/brands'),
        jsonb_build_object('key', 'logo_png', 'auto', true, 'label', 'Email logo (PNG) hosted',
          'done', exists (select 1 from mkt_brands b where b.org_id = o.id and b.active and b.logo_png is not null)),
        jsonb_build_object('key', 'data', 'auto', true, 'label', 'Customer history loaded from their POS',
          'done', exists (select 1 from customers c where c.org_id = o.id),
          'detail', (select to_char(max(date_to), 'DD Mon YYYY') from data_locks d where d.org_id = o.id and d.unlocked_at is null)),
        jsonb_build_object('key', 'reviews', 'auto', true, 'label', 'Google review link for every store',
          'done', not exists (select 1 from stores s where s.org_id = o.id and s.active and s.channel = 'retail' and coalesce(s.google_review_url, '') = '')
                  and exists (select 1 from stores s where s.org_id = o.id and s.active)),
        jsonb_build_object('key', 'site', 'auto', true, 'label', 'Website added and first SEO audit run',
          'done', exists (select 1 from mkt_seo_audits a join mkt_sites t on t.id = a.site_id where t.org_id = o.id), 'href', '#/work/sites'),
        jsonb_build_object('key', 'email', 'auto', true, 'label', 'Email set up: reply-to and footer',
          'done', exists (select 1 from email_settings e where e.org_id = o.id and coalesce(e.reply_to, '') <> '' and coalesce(e.footer, '') <> '')),
        jsonb_build_object('key', 'canva', 'auto', false, 'label', 'Canva hero template in their branding',
          'done', exists (select 1 from mkt_onboarding_ticks t where t.org_id = o.id and t.step = 'canva')
               or exists (select 1 from mkt_canva_templates c join mkt_brands b on b.id = c.brand_id where b.org_id = o.id and c.active), 'href', '#/work/canva'),
        jsonb_build_object('key', 'social', 'auto', false, 'label', 'Facebook, Instagram and Google connected in SocialPilot',
          'done', exists (select 1 from mkt_onboarding_ticks t where t.org_id = o.id and t.step = 'social')),
        jsonb_build_object('key', 'cards', 'auto', false, 'label', 'Counter cards printed (email sign-up and review QR)',
          'done', exists (select 1 from mkt_onboarding_ticks t where t.org_id = o.id and t.step = 'cards'), 'href', '#/work/designs'),
        jsonb_build_object('key', 'sending', 'auto', true, 'label', 'Texts or email switched on',
          'done', exists (select 1 from sms_settings x where x.org_id = o.id and x.mode = 'live') or exists (select 1 from email_settings e where e.org_id = o.id and e.mode = 'live')),
        jsonb_build_object('key', 'first', 'auto', true, 'label', 'First piece approved by the client',
          'done', exists (select 1 from mkt_items i where i.org_id = o.id and i.status in ('approved', 'scheduled', 'done'))
               or exists (select 1 from email_campaigns e where e.org_id = o.id and e.status = 'approved')
               or exists (select 1 from campaigns c where c.org_id = o.id and c.status = 'approved')),
        jsonb_build_object('key', 'report', 'auto', true, 'label', 'First monthly report published',
          'done', exists (select 1 from mkt_reports r where r.org_id = o.id and r.published_at is not null))
      )) x
    from orgs o join org_modules om on om.org_id = o.id and om.module = 'marketing' and om.active
   where o.id = any (app.workroom_org_ids()) and (p_org is null or o.id = p_org)) q $$;

create or replace function public.mkt_onboarding_tick(p_org uuid, p_step text, p_on boolean) returns void
language plpgsql security definer set search_path = public, app as $$
begin
  if not (p_org = any (app.workroom_org_ids())) then raise exception 'not allowed'; end if;
  if p_step not in ('welcome', 'canva', 'social', 'cards') then raise exception 'That step ticks itself.'; end if;
  if p_on then insert into mkt_onboarding_ticks (org_id, step, done_by) values (p_org, p_step, auth.uid()) on conflict do nothing;
  else delete from mkt_onboarding_ticks where org_id = p_org and step = p_step; end if;
end $$;

revoke all on function public.mkt_client_create(jsonb), public.mkt_onboarding(uuid), public.mkt_onboarding_tick(uuid, text, boolean) from anon, public;
grant execute on function public.mkt_client_create(jsonb), public.mkt_onboarding(uuid), public.mkt_onboarding_tick(uuid, text, boolean) to authenticated;
