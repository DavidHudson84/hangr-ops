-- 0137 SDS library screens (plan Steps 5-6): wrappers the SameDay office register and Workroom > SDS library call.
-- The sds schema isn't exposed to the API, so the office reaches it through sameday.* and the Workroom through public.*.
-- Office functions check sameday.is_staff(business); Workroom functions check sds.can_admin() (David only).
-- Privacy (decision 19): nothing an office login can read names or counts another business.

-- ── Office (SameDay) ─────────────────────────────────────────────────────────────────────────────
create or replace function sameday.sds_library(p_business uuid, p_q text default null)
returns jsonb language plpgsql stable security definer set search_path to 'sameday', 'sds', 'pg_temp' as $$
begin
  if not (sameday.is_staff(p_business) or sds.can_admin()) then raise exception 'not allowed'; end if;
  return coalesce((select jsonb_agg(x || jsonb_build_object('on_register', exists (
      select 1 from sameday.chemicals c where c.business_id = p_business and c.is_active and c.product_id = (x->>'id')::uuid)))
    from jsonb_array_elements(sds.library_search(p_q, null)) x), '[]'::jsonb);
end $$;

-- "Not right? Tell Hangr" (a note, no file) on any register row.
create or replace function sameday.sds_tell_hangr(p_chemical uuid, p_note text)
returns uuid language plpgsql security definer set search_path to 'sameday', 'sds', 'pg_temp' as $$
declare v_biz uuid; v_id uuid; c record;
begin
  select * into c from sameday.chemicals where id = p_chemical;
  v_biz := c.business_id;
  if v_biz is null or not (sameday.is_staff(v_biz) or sds.can_admin()) then raise exception 'not allowed'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'say what looks wrong'; end if;
  insert into sds.submissions (business_id, chemical_id, supplier_text, product_text, product_id, note, submitted_by)
  values (v_biz, p_chemical, c.supplier, c.name, c.product_id, left(p_note, 2000), coalesce(auth.jwt()->>'email', 'office'))
  returning id into v_id;
  return v_id;
end $$;

-- A sheet sent from the office (called by Edge Function sds-library with the caller's own token, before the file
-- is stored in the private sds-inbox bucket under inbox/<business>/).
create or replace function sameday.sds_submit(p_business uuid, p_chemical uuid, p_supplier text, p_product text,
  p_note text, p_path text, p_sha text)
returns uuid language plpgsql security definer set search_path to 'sameday', 'sds', 'pg_temp' as $$
declare v_id uuid;
begin
  if not (sameday.is_staff(p_business) or sds.can_admin()) then raise exception 'not allowed'; end if;
  if p_chemical is not null and not exists (select 1 from sameday.chemicals where id = p_chemical and business_id = p_business) then
    raise exception 'that chemical is not on this register'; end if;
  if p_path is null or p_path not like 'inbox/' || p_business || '/%' then raise exception 'bad path'; end if;
  if coalesce(trim(p_product), '') = '' then raise exception 'name the product'; end if;
  insert into sds.submissions (business_id, chemical_id, supplier_text, product_text, file_path, sha256, note, submitted_by)
  values (p_business, p_chemical, nullif(trim(p_supplier), ''), trim(p_product), p_path, p_sha, nullif(trim(p_note), ''),
          coalesce(auth.jwt()->>'email', 'office'))
  returning id into v_id;
  return v_id;
end $$;

-- This business's own submissions and the library products it uses that are still waiting for a sheet.
create or replace function sameday.sds_status(p_business uuid)
returns jsonb language plpgsql stable security definer set search_path to 'sameday', 'sds', 'pg_temp' as $$
begin
  if not (sameday.is_staff(p_business) or sds.can_admin()) then raise exception 'not allowed'; end if;
  return jsonb_build_object(
    'submissions', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'chemical_id', s.chemical_id,
        'product', s.product_text, 'supplier', s.supplier_text, 'has_file', s.file_path is not null, 'status', s.status,
        'note', s.note, 'created_at', s.created_at, 'updated_at', s.updated_at) order by s.created_at desc)
      from sds.submissions s where s.business_id = p_business and s.created_at > now() - interval '180 days'), '[]'::jsonb),
    'awaiting', coalesce((select jsonb_agg(jsonb_build_object('product_id', p.id, 'product', p.name, 'supplier', sp.name,
        'chasing', exists (select 1 from sds.supplier_requests r where r.supplier_id = sp.id and r.status = 'sent')))
      from sds.products p join sds.suppliers sp on sp.id = p.supplier_id
      where p.status = 'awaiting_sds' and exists (select 1 from sameday.chemicals c
        where c.business_id = p_business and c.is_active and c.product_id = p.id)), '[]'::jsonb));
end $$;

revoke all on function sameday.sds_library(uuid, text), sameday.sds_tell_hangr(uuid, text),
  sameday.sds_submit(uuid, uuid, text, text, text, text, text), sameday.sds_status(uuid) from public, anon;
grant execute on function sameday.sds_library(uuid, text), sameday.sds_tell_hangr(uuid, text),
  sameday.sds_submit(uuid, uuid, text, text, text, text, text), sameday.sds_status(uuid) to authenticated, service_role;

-- ── Workroom (David only) ────────────────────────────────────────────────────────────────────────
create or replace function public.sds_work()
returns jsonb language plpgsql stable security definer set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if not sds.can_admin() then raise exception 'Hangr only'; end if;
  return jsonb_build_object(
    'pending', coalesce((select jsonb_agg(to_jsonb(v) - 'extracted' || jsonb_build_object('product', p.name, 'supplier', s.name,
        'supplier_id', s.id, 'current', (select to_jsonb(c) - 'extracted' from sds.versions c where c.id = p.current_version_id),
        'businesses', (select count(distinct ch.business_id) from sameday.chemicals ch where ch.product_id = p.id and ch.is_active))
        order by v.created_at)
      from sds.versions v join sds.products p on p.id = v.product_id join sds.suppliers s on s.id = p.supplier_id
      where v.review_status = 'pending'), '[]'::jsonb),
    'submissions', coalesce((select jsonb_agg(to_jsonb(x) || jsonb_build_object('business', b.name, 'chemical', ch.name,
        'linked_product', lp.name) order by x.created_at)
      from sds.submissions x join sameday.businesses b on b.id = x.business_id
      left join sameday.chemicals ch on ch.id = x.chemical_id left join sds.products lp on lp.id = x.product_id
      where x.status = 'pending'), '[]'::jsonb),
    'products', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'supplier', s.name, 'supplier_id', s.id,
        'aliases', p.aliases, 'used_for', p.used_for, 'category', p.category, 'status', p.status, 'notes', p.notes,
        'version', v.version, 'issued', v.issued, 'review_from', coalesce(v.reviewed_confirmed_on, v.issued),
        'file_path', v.file_path, 'signal_word', v.signal_word, 'dangerous_goods', v.dangerous_goods, 'dg_class', v.dg_class,
        'versions', (select count(*) from sds.versions a where a.product_id = p.id),
        'businesses', (select count(distinct ch.business_id) from sameday.chemicals ch where ch.product_id = p.id and ch.is_active))
        order by s.name, p.name)
      from sds.products p join sds.suppliers s on s.id = p.supplier_id left join sds.versions v on v.id = p.current_version_id), '[]'::jsonb),
    'suppliers', coalesce((select jsonb_agg(to_jsonb(s) || jsonb_build_object(
        'products', (select count(*) from sds.products p where p.supplier_id = s.id and p.status <> 'withdrawn'),
        'due', (select count(*) from sds.renewal_due() d where d.supplier_id = s.id),
        'requests', coalesce((select jsonb_agg(jsonb_build_object('sent_at', r.sent_at, 'round', r.round, 'status', r.status, 'note', r.note) order by r.sent_at desc)
           from sds.supplier_requests r where r.supplier_id = s.id), '[]'::jsonb)) order by s.name)
      from sds.suppliers s), '[]'::jsonb),
    'due', coalesce((select jsonb_agg(to_jsonb(d)) from sds.renewal_due() d), '[]'::jsonb),
    'coverage', coalesce((select jsonb_agg(jsonb_build_object('business', b.name, 'linked',
        (select count(*) from sameday.chemicals c where c.business_id = b.id and c.is_active and c.product_id is not null),
        'unlinked', (select count(*) from sameday.chemicals c where c.business_id = b.id and c.is_active and c.product_id is null),
        'unseen', (select count(*) from sds.notices n where n.business_id = b.id and n.seen_at is null),
        'unlinked_names', (select jsonb_agg(c.name order by c.name) from sameday.chemicals c
           where c.business_id = b.id and c.is_active and c.product_id is null)) order by b.name)
      from sameday.businesses b where exists (select 1 from sameday.chemicals c where c.business_id = b.id)), '[]'::jsonb));
end $$;

create or replace function public.sds_work_product(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if not sds.can_admin() then raise exception 'Hangr only'; end if;
  return sds.product_get(p_id) || jsonb_build_object(
    'all_versions', coalesce((select jsonb_agg(to_jsonb(v) - 'extracted' order by v.issued desc nulls last, v.created_at desc)
      from sds.versions v where v.product_id = p_id), '[]'::jsonb),
    'used_by', coalesce((select jsonb_agg(jsonb_build_object('business', b.name, 'chemical', c.name,
        'seen_current', c.seen_version_id = p.current_version_id) order by b.name)
      from sameday.chemicals c join sameday.businesses b on b.id = c.business_id join sds.products p on p.id = c.product_id
      where c.product_id = p_id and c.is_active), '[]'::jsonb));
end $$;

create or replace function public.sds_work_version_set(p_id uuid, p jsonb) returns void language sql security definer
  set search_path to 'sds', 'public', 'pg_temp' as $$ select sds.version_set(p_id, p) $$;
create or replace function public.sds_work_approve(p_id uuid, p_note text default null) returns jsonb language sql security definer
  set search_path to 'sds', 'public', 'pg_temp' as $$ select sds.version_approve(p_id, p_note) $$;
create or replace function public.sds_work_reject(p_id uuid, p_note text) returns void language sql security definer
  set search_path to 'sds', 'public', 'pg_temp' as $$ select sds.version_reject(p_id, p_note) $$;
create or replace function public.sds_work_supplier_save(p jsonb) returns uuid language sql security definer
  set search_path to 'sds', 'public', 'pg_temp' as $$ select sds.supplier_upsert(p) $$;
create or replace function public.sds_work_product_save(p jsonb) returns uuid language sql security definer
  set search_path to 'sds', 'public', 'pg_temp' as $$ select sds.product_upsert(p || jsonb_build_object('by', coalesce(auth.jwt()->>'email', 'Hangr'))) $$;

-- "Still current" from the supplier: restarts the five-year clock without a new file.
create or replace function public.sds_work_confirm_current(p_version uuid, p_on date default current_date)
returns void language plpgsql security definer set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if not sds.can_admin() then raise exception 'Hangr only'; end if;
  update sds.versions set reviewed_confirmed_on = p_on where id = p_version and review_status = 'approved' and superseded_at is null;
  if not found then raise exception 'only the current approved sheet can be confirmed'; end if;
end $$;

-- Close a client submission: done (a note answered, or a sheet taken in through sds-library 'accept') or rejected.
create or replace function public.sds_work_submission_close(p_id uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if not sds.can_admin() then raise exception 'Hangr only'; end if;
  if p_status not in ('accepted', 'rejected') then raise exception 'accepted or rejected'; end if;
  update sds.submissions set status = p_status,
    note = concat_ws(E'\n', note, case when coalesce(trim(p_note), '') <> '' then 'Hangr: ' || p_note end)
  where id = p_id and status = 'pending';
  if not found then raise exception 'submission is not pending'; end if;
end $$;

-- Called by sds-library 'accept' (service role): record the version made from a submission and link the register row.
create or replace function public.sds_submission_taken(p_id uuid, p_product uuid, p_version uuid)
returns void language plpgsql security definer set search_path to 'sds', 'public', 'pg_temp' as $$
declare v_chem uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service role only'; end if;
  update sds.submissions set status = 'accepted', product_id = p_product, version_id = p_version
   where id = p_id and status = 'pending' returning chemical_id into v_chem;
  if not found then raise exception 'submission is not pending'; end if;
  if v_chem is not null then
    update sameday.chemicals set product_id = p_product, updated_by = 'Hangr' where id = v_chem and product_id is null;
  end if;
end $$;

revoke all on function public.sds_work(), public.sds_work_product(uuid), public.sds_work_version_set(uuid, jsonb),
  public.sds_work_approve(uuid, text), public.sds_work_reject(uuid, text), public.sds_work_supplier_save(jsonb),
  public.sds_work_product_save(jsonb), public.sds_work_confirm_current(uuid, date),
  public.sds_work_submission_close(uuid, text, text), public.sds_submission_taken(uuid, uuid, uuid) from public, anon;
grant execute on function public.sds_work(), public.sds_work_product(uuid), public.sds_work_version_set(uuid, jsonb),
  public.sds_work_approve(uuid, text), public.sds_work_reject(uuid, text), public.sds_work_supplier_save(jsonb),
  public.sds_work_product_save(jsonb), public.sds_work_confirm_current(uuid, date),
  public.sds_work_submission_close(uuid, text, text) to authenticated, service_role;
grant execute on function public.sds_submission_taken(uuid, uuid, uuid) to service_role;

-- sds-library reads and drops a submission through these (the sds schema isn't exposed to the API, even for the service role).
create or replace function public.sds_submission_get(p_id uuid) returns jsonb language plpgsql stable security definer
  set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service role only'; end if;
  return (select to_jsonb(s) from sds.submissions s where s.id = p_id);
end $$;
create or replace function public.sds_submission_drop(p_id uuid) returns void language plpgsql security definer
  set search_path to 'sds', 'public', 'pg_temp' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service role only'; end if;
  delete from sds.submissions where id = p_id and status = 'pending';
end $$;
revoke all on function public.sds_submission_get(uuid), public.sds_submission_drop(uuid) from public, anon, authenticated;
grant execute on function public.sds_submission_get(uuid), public.sds_submission_drop(uuid) to service_role;
