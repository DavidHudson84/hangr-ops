-- 0135 A new SDS uploaded from the office register on a chemical that follows the Hangr library would be
-- silently replaced by the library's sheet (0133 mirror). Say so instead, until the register screen gets its
-- "Send Hangr a sheet" button (plan Step 5). The office form only sends sds_path when a file is uploaded.
create or replace function sameday.chemicals_library_mirror() returns trigger
language plpgsql security definer set search_path to 'sameday', 'sds', 'pg_temp' as $$
declare v sds.versions%rowtype;
begin
  if new.product_id is null then return new; end if;
  select x.* into v from sds.products p join sds.versions x on x.id = p.current_version_id where p.id = new.product_id;
  if not found then return new; end if;
  if tg_op = 'UPDATE' and old.product_id is not distinct from new.product_id
     and new.sds_path is distinct from old.sds_path and new.sds_path is distinct from v.file_path then
    raise exception 'This chemical''s safety data sheet comes from the Hangr library, so every business using it stays on the same sheet. Email the new sheet to David (or sds@hangr.au once it''s live) and it will update here once checked.';
  end if;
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
