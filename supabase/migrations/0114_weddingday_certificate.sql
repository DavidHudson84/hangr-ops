-- WeddingDay certificate (16 Dec 2026): business logo on the certificate, and the inspector signs on screen
-- when finishing the post-inspection (photo kind 'inspector_sig', PNG, one per gown, never on the customer page).
alter table wd.settings add column if not exists logo_url text;
update wd.settings set logo_url = 'brand/master.svg' where org_id = (select id from public.orgs where slug = 'master') and logo_url is null;

create or replace function public.wd_home(p_token text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare m record; s wd.settings;
begin
  select * into m from wd.me(p_token);
  select * into s from wd.settings where org_id = m.org_id;
  return jsonb_build_object(
    'me', jsonb_build_object('id', m.person_id, 'name', m.name, 'role', m.role, 'via', m.via,
       'org', coalesce(s.business_name, (select name from public.orgs where id = m.org_id)), 'org_id', m.org_id),
    'slug', (select slug from public.orgs where id = m.org_id),
    'logo_url', s.logo_url, 'phone', s.phone,
    'stores', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name), '[]') from public.stores
                where org_id = m.org_id and active and channel = 'retail'),
    'services', (select coalesce(jsonb_agg(to_jsonb(x) order by x.is_extra, x.sort, x.name), '[]') from wd.services x where x.org_id = m.org_id and x.active),
    'terms', s.terms, 'terms_approved', s.terms_approved, 'public_url', s.public_url,
    'templates', (select coalesce(jsonb_agg(jsonb_build_object('key', key, 'label', label, 'approved', approved)), '[]') from wd.templates where org_id = m.org_id),
    'new_bookings', (select count(*) from wd.bookings where org_id = m.org_id and status = 'new'));
end $$;

create or replace function public.wd_photo_add(p_gown uuid, p_kind text, p_caption text default null, p_token text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m record; g wd.gowns; v_id uuid := gen_random_uuid(); v_path text; v_sig boolean := p_kind in ('signature', 'inspector_sig');
begin
  if p_kind not in ('intake', 'mark', 'after', 'boxed', 'other', 'signature', 'inspector_sig') then raise exception 'Unknown photo type.'; end if;
  select * into m from wd.can_edit(p_token) as x(person_id uuid, org_id uuid, name text, role text, via text);
  g := wd.gown_of(p_gown, m.org_id);
  v_path := g.org_id || '/' || g.id || '/' || v_id || case when v_sig then '.png' else '.jpg' end;
  if v_sig then update wd.photos set removed_at = now() where gown_id = g.id and kind = p_kind and removed_at is null; end if;
  insert into wd.photos (id, gown_id, kind, path, caption, by_name) values (v_id, g.id, p_kind, v_path, nullif(trim(p_caption), ''), m.name);
  return jsonb_build_object('id', v_id, 'path', v_path);
end $$;

create or replace function public.wd_stage(p_gown uuid, p_stage text, p_extra jsonb default '{}'::jsonb, p_token text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m record; g wd.gowns; v_next text;
begin
  select * into m from wd.can_edit(p_token) as x(person_id uuid, org_id uuid, name text, role text, via text);
  g := wd.gown_of(p_gown, m.org_id);
  if g.cancelled_at is not null then raise exception 'This gown was cancelled.'; end if;
  if g.hold_reason is not null then raise exception 'This gown is on hold: %. Take it off hold first.', g.hold_reason; end if;
  v_next := wd.next_stage(g.stage, g.includes_box);
  if v_next is null then raise exception 'This gown is already collected.'; end if;
  if p_stage <> v_next then raise exception 'The next step for this gown is "%", not "%".', v_next, p_stage; end if;
  if p_stage = 'received' and g.ack_at is null then raise exception 'The customer hasn''t signed the pre-inspection report yet.'; end if;
  if p_stage = 'inspected' then
    if p_extra->'condition' is null or coalesce(p_extra->'condition'->>'overall', '') = '' then raise exception 'Grade the gown (at least Overall) to finish the post-inspection.'; end if;
    if not exists (select 1 from wd.photos where gown_id = g.id and kind = 'after' and removed_at is null) then
      raise exception 'Take at least one after photo before finishing the post-inspection.'; end if;
    if not exists (select 1 from wd.photos where gown_id = g.id and kind = 'inspector_sig' and removed_at is null and by_name = m.name and at > now() - interval '30 minutes') then
      raise exception 'Sign the post-inspection first. It goes on the certificate.'; end if;
    update wd.gowns set condition = p_extra->'condition', post_notes = nullif(trim(p_extra->>'notes'), '') where id = g.id;
  end if;
  if p_stage = 'collected' then
    if coalesce(trim(p_extra->>'collected_by'), '') = '' then raise exception 'Who collected it (or delivered to)?'; end if;
    update wd.gowns set collected_by = trim(p_extra->>'collected_by') where id = g.id;
  end if;
  insert into wd.events (gown_id, stage, by_person, by_name, note) values (g.id, p_stage, m.person_id, m.name, nullif(trim(p_extra->>'note'), ''));
  update wd.gowns set stage = p_stage, updated_at = now() where id = g.id returning * into g;
  return wd.gown_json(g);
end $$;
