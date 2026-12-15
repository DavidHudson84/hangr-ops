-- WeddingDay: allow the inspector's signature as a photo kind (16 Dec 2026; 0114 missed the check constraint).
alter table wd.photos drop constraint photos_kind_check;
alter table wd.photos add constraint photos_kind_check check (kind in ('intake','mark','after','boxed','signature','inspector_sig','other'));
