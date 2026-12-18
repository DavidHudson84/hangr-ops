-- 0139 SDS library: TrainingDay and stock links (AIOS plan 2026-12-18-hangr-sds-library-build.md, Steps 9 and 10).
-- TrainingDay: a business ties a course to the library products it covers. When Hangr approves a new sheet for one of
-- those products and its hazards, PPE, first aid or dangerous goods details changed, the course is flagged "Sheet
-- changed, review" for that business. An admin reviews it and chooses whether everyone redoes the course (the same
-- re-train mechanism as award changes: training.rules.retrain_after). Nothing re-requires itself.
-- Stock: a stock item can be put on the chemical register straight from the library (creates or reuses the register
-- row and links the item to it).

create table if not exists training.course_products (
  org_id uuid not null references public.orgs(id) on delete cascade,
  course_id uuid not null references training.courses(id) on delete cascade,
  product_id uuid not null references sds.products(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (org_id, course_id, product_id));
alter table training.course_products enable row level security;
revoke all on training.course_products from anon, authenticated;

alter table training.rules
  add column if not exists sds_review_due boolean not null default false,
  add column if not exists sds_review_note text,
  add column if not exists sds_reviewed_at timestamptz;

-- A business was told about a new sheet (sds.notices): flag the courses that business tied to that product.
create or replace function training.sds_notice_flag() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_what text; v_line text;
begin
  if new.changes ? 'first_sheet' then return new; end if;
  select string_agg(distinct case k when 'hazards' then 'hazards' when 'ppe' then 'PPE' when 'first_aid' then 'first aid'
           when 'signal_word' then 'signal word' when 'hazardous' then 'hazardous' else 'dangerous goods' end, ', ')
    into v_what from jsonb_object_keys(new.changes) k;
  if v_what is null then return new; end if;
  select format('%s sheet changed %s: %s', p.name, to_char(now() at time zone 'Australia/Melbourne', 'FMDD Mon YYYY'), v_what)
    into v_line from sds.products p where p.id = new.product_id;
  insert into training.rules (org_id, course_id, sds_review_due, sds_review_note)
  select cp.org_id, cp.course_id, true, v_line
  from training.course_products cp join public.sameday_orgs so on so.org_id = cp.org_id and so.business_id = new.business_id
  where cp.product_id = new.product_id
  on conflict (org_id, course_id) do update set sds_review_due = true,
    sds_review_note = case when training.rules.sds_review_due then concat_ws(E'\n', training.rules.sds_review_note, excluded.sds_review_note)
                           else excluded.sds_review_note end,
    updated_at = now();
  return new;
end $$;
drop trigger if exists notices_training_flag on sds.notices;
create trigger notices_training_flag after insert on sds.notices for each row execute function training.sds_notice_flag();

-- ── TrainingDay RPCs (Ops login; training.who decides the business) ──────────────────────────────
-- Courses tied to products, and any waiting for review. Admins and view-only logins.
create or replace function public.tr_sds(p_token text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare w record;
begin
  select * into w from training.who(p_token);
  if not (w.is_admin or w.is_reader) then raise exception 'Admins only.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('course_id', c.id, 'slug', c.slug, 'title', c.title,
      'review_due', coalesce(r.sds_review_due, false), 'note', r.sds_review_note, 'reviewed_at', r.sds_reviewed_at,
      'products', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'supplier', s.name,
            'signal_word', v.signal_word, 'dg', v.dangerous_goods, 'dg_class', v.dg_class) order by p.name), '[]')
          from training.course_products cp join sds.products p on p.id = cp.product_id join sds.suppliers s on s.id = p.supplier_id
          left join sds.versions v on v.id = p.current_version_id
          where cp.org_id = w.org_id and cp.course_id = c.id)) order by c.sort, c.title)
    from training.courses c left join training.rules r on r.org_id = w.org_id and r.course_id = c.id
    where (c.org_id is null or c.org_id = w.org_id) and c.status <> 'retired'
      and (exists (select 1 from training.course_products cp where cp.org_id = w.org_id and cp.course_id = c.id)
           or coalesce(r.sds_review_due, false))), '[]');
end $$;

-- Library products to pick from (any signed-in admin of a business; the library is readable by every Hangr login).
create or replace function public.tr_sds_search(p_q text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare w record;
begin
  select * into w from training.who(null);
  if not w.is_admin then raise exception 'Admins only.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'supplier', s.name,
      'signal_word', v.signal_word, 'dg', v.dangerous_goods, 'on_register', p.mine) order by p.mine desc, s.name, p.name)
    from (select x.*, exists (select 1 from sameday.chemicals ch join public.sameday_orgs so on so.business_id = ch.business_id
                              where so.org_id = w.org_id and ch.product_id = x.id and ch.is_active) mine
          from sds.products x where x.status <> 'withdrawn') p
    join sds.suppliers s on s.id = p.supplier_id left join sds.versions v on v.id = p.current_version_id
    where coalesce(p_q, '') = '' or p.name ilike '%' || p_q || '%' or s.name ilike '%' || p_q || '%'
       or exists (select 1 from unnest(p.aliases) a where a ilike '%' || p_q || '%')), '[]');
end $$;

create or replace function public.tr_sds_set(p_course uuid, p_products uuid[]) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare w record;
begin
  select * into w from training.who(null);
  if not w.is_admin then raise exception 'Admins only.'; end if;
  if not exists (select 1 from training.courses where id = p_course and (org_id is null or org_id = w.org_id)) then raise exception 'Course not found.'; end if;
  delete from training.course_products where org_id = w.org_id and course_id = p_course and not (product_id = any(coalesce(p_products, '{}')));
  insert into training.course_products (org_id, course_id, product_id)
  select w.org_id, p_course, x from unnest(coalesce(p_products, '{}')) x
   where exists (select 1 from sds.products where id = x) on conflict do nothing;
end $$;

-- Reviewed: clear the flag; p_retrain makes everyone in the business redo the course from now.
create or replace function public.tr_sds_review(p_course uuid, p_retrain boolean, p_note text default null) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare w record;
begin
  select * into w from training.who(null);
  if not w.is_admin then raise exception 'Admins only.'; end if;
  update training.rules set sds_review_due = false, sds_reviewed_at = now(),
    sds_review_note = concat_ws(E'\n', sds_review_note, format('Reviewed %s%s%s', to_char(now() at time zone 'Australia/Melbourne', 'FMDD Mon YYYY'),
      case when p_retrain then ': everyone redoes it' else ': no re-training needed' end,
      case when nullif(trim(p_note), '') is not null then ' (' || trim(p_note) || ')' else '' end)),
    retrain_after = case when p_retrain then now() else retrain_after end, updated_at = now()
  where org_id = w.org_id and course_id = p_course and sds_review_due;
  if not found then raise exception 'Nothing waiting for review on that course.'; end if;
end $$;

revoke all on function public.tr_sds(text), public.tr_sds_search(text), public.tr_sds_set(uuid, uuid[]), public.tr_sds_review(uuid, boolean, text) from public, anon;
grant execute on function public.tr_sds(text), public.tr_sds_search(text), public.tr_sds_set(uuid, uuid[]), public.tr_sds_review(uuid, boolean, text) to authenticated;

-- ── Stock: put a stock item on the chemical register from the library ────────────────────────────
create or replace function sameday.stock_item_add_to_register(p_item uuid, p_product uuid)
returns uuid language plpgsql security definer set search_path to 'sameday', 'sds', 'pg_temp' as $$
declare v_biz uuid; v_chem uuid;
begin
  select business_id into v_biz from sameday.stock_items where id = p_item;
  if v_biz is null or not (sameday.is_staff(v_biz) or sds.can_admin()) then raise exception 'not allowed'; end if;
  select id into v_chem from sameday.chemicals where business_id = v_biz and product_id = p_product and is_active limit 1;
  if v_chem is null then
    perform sameday.chemical_add_from_library(v_biz, array[p_product]);
    select id into v_chem from sameday.chemicals where business_id = v_biz and product_id = p_product and is_active limit 1;
  end if;
  if v_chem is null then raise exception 'that product is not in the library'; end if;
  update sameday.stock_items set chemical_id = v_chem, updated_at = now(), updated_by = coalesce(auth.jwt()->>'email', 'Hangr') where id = p_item;
  return v_chem;
end $$;
revoke all on function sameday.stock_item_add_to_register(uuid, uuid) from public, anon;
grant execute on function sameday.stock_item_add_to_register(uuid, uuid) to authenticated, service_role;
