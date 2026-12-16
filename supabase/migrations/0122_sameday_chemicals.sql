-- SameDay chemical register and safety data sheets (16 Dec 2026).
-- OHS Regulations 2017 r.162: employers keep a register of hazardous substances with a current SDS
-- for each (WorkSafe: SDS reviewed at least every 5 years); the Dangerous Goods (Storage and Handling)
-- Regulations 2022 add a dangerous goods register (UN number, class, packing group, quantity).
-- Office edits in SameDay > Chemicals; plant staff read it from the checklist with their PIN.
-- SDS PDFs are supplier documents, published anyway, so they sit in a public bucket under random paths.

create table if not exists sameday.chemicals (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references sameday.businesses(id) on delete restrict,
  name text not null,
  supplier text,
  supplier_contact text,
  supplier_email text,
  supplier_phone text,
  used_for text,
  locations text,
  container text,
  qty_on_hand text,
  hazardous boolean not null default true,
  dangerous_goods boolean not null default false,
  dg_class text,
  un_number text,
  packing_group text,
  signal_word text check (signal_word in ('Danger','Warning','None')),
  hazards text,
  ppe text,
  first_aid text,
  sds_path text,
  sds_file_name text,
  sds_issued date,
  sds_requested_on date,
  risk_assessed_on date,
  risk_notes text,
  labelled boolean,
  notes text,
  is_active boolean not null default true,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists chemicals_biz on sameday.chemicals (business_id, is_active, name);

drop trigger if exists chemicals_touch on sameday.chemicals;
create trigger chemicals_touch before update on sameday.chemicals
  for each row execute function sameday.touch_updated_at();

alter table sameday.chemicals enable row level security;
drop policy if exists chemicals_read on sameday.chemicals;
create policy chemicals_read on sameday.chemicals for select to authenticated using (sameday.is_staff(business_id));
drop policy if exists chemicals_ins on sameday.chemicals;
create policy chemicals_ins on sameday.chemicals for insert to authenticated with check (sameday.is_staff(business_id));
drop policy if exists chemicals_upd on sameday.chemicals;
create policy chemicals_upd on sameday.chemicals for update to authenticated
  using (sameday.is_staff(business_id)) with check (sameday.is_staff(business_id));
grant select, insert, update on sameday.chemicals to authenticated;
grant all on sameday.chemicals to service_role;

-- SDS bucket: public read, office upload.
insert into storage.buckets (id, name, public) values ('sameday-sds', 'sameday-sds', true) on conflict (id) do nothing;
drop policy if exists sameday_sds_add on storage.objects;
create policy sameday_sds_add on storage.objects for insert to authenticated
  with check (bucket_id = 'sameday-sds' and sameday.is_staff());

-- Plant staff (PIN) read the register: everything they need at the drum, nothing about suppliers.
create or replace function sameday.crew_chemicals(p_token text)
returns jsonb language plpgsql security definer set search_path to 'sameday', 'extensions', 'pg_temp' as $$
declare v_crew uuid := sameday.crew_from_token(p_token); v_biz uuid;
begin
  select c.business_id into v_biz from sameday.crew c where c.id = v_crew;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', k.id, 'name', k.name, 'used_for', k.used_for, 'locations', k.locations,
      'signal_word', k.signal_word, 'hazards', k.hazards, 'ppe', k.ppe, 'first_aid', k.first_aid,
      'dangerous_goods', k.dangerous_goods, 'dg_class', k.dg_class, 'un_number', k.un_number,
      'sds_path', k.sds_path, 'sds_issued', k.sds_issued) order by k.name)
    from sameday.chemicals k where k.business_id = v_biz and k.is_active), '[]'::jsonb);
end $$;
revoke all on function sameday.crew_chemicals(text) from public;
grant execute on function sameday.crew_chemicals(text) to anon, authenticated, service_role;
