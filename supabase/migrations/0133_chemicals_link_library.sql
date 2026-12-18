-- 0133 Link each business's chemical register to the Hangr SDS library (AIOS plans/2026-12-18-hangr-sds-library-build.md).
-- A linked row's hazard and SDS columns are a locked mirror of the library product's current approved version:
-- the trigger below rewrites them from the library on every insert and update, so they can't drift, and the
-- existing screens (office register, crew Chemicals, print) keep working unchanged. The business's own facts
-- (where kept, container, quantity, risk assessment, labelling, notes, used for, supplier rep) stay its own.
-- Approving a new version (sds.version_approve) refreshes every linked row and writes a notice per business.

alter table sameday.chemicals add column if not exists product_id uuid references sds.products(id);
alter table sameday.chemicals add column if not exists seen_version_id uuid references sds.versions(id);
alter table sameday.chemicals add column if not exists linked_at timestamptz;
alter table sameday.chemicals add column if not exists risk_review_due boolean not null default false;
create index if not exists chemicals_product on sameday.chemicals (product_id) where product_id is not null;

-- Library wins on linked rows (a product still awaiting its first sheet leaves the row's own values alone).
create or replace function sameday.chemicals_library_mirror() returns trigger
language plpgsql security definer set search_path to 'sameday', 'sds', 'pg_temp' as $$
declare v sds.versions%rowtype;
begin
  if new.product_id is null then return new; end if;
  select x.* into v from sds.products p join sds.versions x on x.id = p.current_version_id where p.id = new.product_id;
  if not found then return new; end if;
  new.hazardous := v.hazardous;        new.signal_word := v.signal_word;
  new.hazards := v.hazards;            new.ppe := v.ppe;                 new.first_aid := v.first_aid;
  new.dangerous_goods := v.dangerous_goods; new.dg_class := v.dg_class;
  new.un_number := v.un_number;        new.packing_group := v.packing_group;
  new.sds_path := v.file_path;         new.sds_file_name := v.file_name; new.sds_issued := v.issued;
  if tg_op = 'INSERT' or old.product_id is distinct from new.product_id then
    new.linked_at := now();
    new.seen_version_id := coalesce(new.seen_version_id, v.id);
  end if;
  return new;
end $$;
drop trigger if exists chemicals_library_mirror on sameday.chemicals;
create trigger chemicals_library_mirror before insert or update on sameday.chemicals
  for each row execute function sameday.chemicals_library_mirror();

-- Register as screens will read it from Step 5: library details, newer sheet not yet marked seen, stock on hand.
create or replace view sameday.v_chemicals with (security_invoker = true) as
select c.*,
       p.name as library_product, s.name as library_supplier, p.status as library_status,
       v.version as library_version, v.issued as library_issued,
       (c.product_id is not null and p.current_version_id is not null
          and p.current_version_id is distinct from c.seen_version_id) as newer_version,
       coalesce(v.reviewed_confirmed_on, c.sds_issued) as sds_review_from,
       case when c.sds_path is null then case when c.product_id is not null then 'awaiting library' else 'missing' end
            when coalesce(v.reviewed_confirmed_on, c.sds_issued) is null then 'no issue date'
            when coalesce(v.reviewed_confirmed_on, c.sds_issued) < current_date - interval '5 years' then 'over 5 years'
            when coalesce(v.reviewed_confirmed_on, c.sds_issued) < current_date - interval '54 months' then 'due within 6 months'
            else 'current' end as sds_status,
       (select sum(m.qty) from sameday.stock_items i join sameday.stock_moves m on m.item_id = i.id
         where i.chemical_id = c.id) as stock_on_hand
from sameday.chemicals c
left join sds.products p on p.id = c.product_id
left join sds.suppliers s on s.id = p.supplier_id
left join sds.versions v on v.id = p.current_version_id;
grant select on sameday.v_chemicals to authenticated, service_role;

-- ── Library approvals (David only) ───────────────────────────────────────────────────────────────
create or replace function sds.version_approve(p_id uuid, p_note text default null)
returns jsonb language plpgsql security definer set search_path to 'sds', 'sameday', 'public', 'pg_temp' as $$
declare v sds.versions%rowtype; prev sds.versions%rowtype; v_prev uuid; v_changes jsonb := '{}'; v_risk boolean := false;
        v_n int := 0; f text;
begin
  if not sds.can_admin() then raise exception 'Hangr only'; end if;
  select * into v from sds.versions where id = p_id;
  if not found then raise exception 'no such version'; end if;
  if v.review_status = 'approved' then raise exception 'already approved'; end if;
  select current_version_id into v_prev from sds.products where id = v.product_id for update;
  if v_prev is not null then
    select * into prev from sds.versions where id = v_prev;
    foreach f in array array['hazardous','signal_word','hazards','ppe','first_aid','dangerous_goods','dg_class','un_number','packing_group'] loop
      if (to_jsonb(prev)->f) is distinct from (to_jsonb(v)->f) then
        v_changes := v_changes || jsonb_build_object(f, jsonb_build_object('old', to_jsonb(prev)->f, 'new', to_jsonb(v)->f));
        if f in ('hazardous','signal_word','hazards','dangerous_goods','dg_class','un_number','packing_group') then v_risk := true; end if;
      end if;
    end loop;
    update sds.versions set superseded_at = now() where id = v_prev;
  else
    v_changes := jsonb_build_object('first_sheet', true); v_risk := true;
  end if;
  update sds.versions set review_status = 'approved', reviewed_at = now(), review_note = p_note,
    reviewed_by = case when public.is_platform_admin() then 'David' else 'Hangr' end where id = p_id;
  update sds.products set current_version_id = p_id, status = 'live' where id = v.product_id;
  insert into sds.notices (business_id, chemical_id, product_id, from_version_id, to_version_id, changes, needs_risk_review)
    select c.business_id, c.id, v.product_id, v_prev, p_id, v_changes, v_risk
    from sameday.chemicals c where c.product_id = v.product_id and c.is_active;
  get diagnostics v_n = row_count;
  -- Refresh every linked row (the mirror trigger copies the new sheet in).
  update sameday.chemicals set risk_review_due = risk_review_due or v_risk, updated_by = 'Hangr library'
   where product_id = v.product_id;
  return jsonb_build_object('approved', p_id, 'businesses_told', v_n, 'changes', v_changes);
end $$;

create or replace function sds.version_reject(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if not sds.can_admin() then raise exception 'Hangr only'; end if;
  update sds.versions set review_status = 'rejected', reviewed_at = now(), review_note = p_note,
    reviewed_by = case when public.is_platform_admin() then 'David' else 'Hangr' end
  where id = p_id and review_status = 'pending';
  if not found then raise exception 'only a pending version can be rejected'; end if;
end $$;

-- ── Office (SameDay staff of that business) ──────────────────────────────────────────────────────
create or replace function sameday.chemical_link(p_id uuid, p_product uuid)
returns void language plpgsql security definer set search_path to 'sameday', 'sds', 'pg_temp' as $$
declare v_biz uuid;
begin
  select business_id into v_biz from sameday.chemicals where id = p_id;
  if v_biz is null or not (sameday.is_staff(v_biz) or sds.can_admin()) then raise exception 'not allowed'; end if;
  if not exists (select 1 from sds.products where id = p_product and status <> 'withdrawn') then raise exception 'no such library product'; end if;
  update sameday.chemicals set product_id = p_product,
    seen_version_id = (select current_version_id from sds.products where id = p_product),
    updated_by = coalesce(auth.jwt()->>'email', 'Hangr') where id = p_id;
end $$;

create or replace function sameday.chemical_unlink(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path to 'sameday', 'sds', 'pg_temp' as $$
declare v_biz uuid;
begin
  select business_id into v_biz from sameday.chemicals where id = p_id;
  if v_biz is null or not (sameday.is_staff(v_biz) or sds.can_admin()) then raise exception 'not allowed'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'say why it no longer follows the library sheet'; end if;
  update sameday.chemicals set product_id = null, seen_version_id = null,
    notes = concat_ws(E'\n', notes, to_char(now() at time zone 'Australia/Melbourne', 'DD Mon YYYY') || ': unlinked from the Hangr library: ' || p_reason),
    updated_by = coalesce(auth.jwt()->>'email', 'Hangr') where id = p_id;
end $$;

create or replace function sameday.chemical_add_from_library(p_business uuid, p_products uuid[])
returns int language plpgsql security definer set search_path to 'sameday', 'sds', 'pg_temp' as $$
declare v_n int;
begin
  if not (sameday.is_staff(p_business) or sds.can_admin()) then raise exception 'not allowed'; end if;
  insert into sameday.chemicals (business_id, name, supplier, used_for, product_id, seen_version_id, updated_by)
  select p_business, p.name, s.name, p.used_for, p.id, p.current_version_id, coalesce(auth.jwt()->>'email', 'Hangr')
  from sds.products p join sds.suppliers s on s.id = p.supplier_id
  where p.id = any(p_products) and p.status <> 'withdrawn'
    and not exists (select 1 from sameday.chemicals c where c.business_id = p_business and c.product_id = p.id and c.is_active);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- "Staff told": mark the current library version seen (all linked rows when p_ids is null).
create or replace function sameday.chemicals_mark_seen(p_business uuid, p_ids uuid[] default null)
returns int language plpgsql security definer set search_path to 'sameday', 'sds', 'pg_temp' as $$
declare v_n int; v_who text := coalesce(auth.jwt()->>'email', 'Hangr');
begin
  if not (sameday.is_staff(p_business) or sds.can_admin()) then raise exception 'not allowed'; end if;
  update sameday.chemicals c set seen_version_id = p.current_version_id, updated_by = v_who
    from sds.products p
   where p.id = c.product_id and c.business_id = p_business and (p_ids is null or c.id = any(p_ids))
     and p.current_version_id is distinct from c.seen_version_id;
  get diagnostics v_n = row_count;
  update sds.notices set seen_at = now(), seen_by = v_who
   where business_id = p_business and seen_at is null and (p_ids is null or chemical_id = any(p_ids));
  return v_n;
end $$;

-- Notices a business hasn't marked seen.
create or replace function sameday.chemical_notices(p_business uuid)
returns jsonb language plpgsql stable security definer set search_path to 'sameday', 'sds', 'pg_temp' as $$
begin
  if not (sameday.is_staff(p_business) or sds.can_admin()) then raise exception 'not allowed'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'chemical_id', n.chemical_id, 'product', p.name,
      'version', v.version, 'issued', v.issued, 'changes', n.changes, 'needs_risk_review', n.needs_risk_review,
      'created_at', n.created_at) order by n.created_at desc)
    from sds.notices n join sds.products p on p.id = n.product_id join sds.versions v on v.id = n.to_version_id
    where n.business_id = p_business and n.seen_at is null), '[]'::jsonb);
end $$;

revoke all on function sds.version_approve(uuid, text), sds.version_reject(uuid, text),
  sameday.chemical_link(uuid, uuid), sameday.chemical_unlink(uuid, text),
  sameday.chemical_add_from_library(uuid, uuid[]), sameday.chemicals_mark_seen(uuid, uuid[]),
  sameday.chemical_notices(uuid), sameday.chemicals_library_mirror() from public;
grant execute on function sds.version_approve(uuid, text), sds.version_reject(uuid, text),
  sameday.chemical_link(uuid, uuid), sameday.chemical_unlink(uuid, text),
  sameday.chemical_add_from_library(uuid, uuid[]), sameday.chemicals_mark_seen(uuid, uuid[]),
  sameday.chemical_notices(uuid) to authenticated, service_role;
