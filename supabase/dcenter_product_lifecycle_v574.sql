-- Install in the same Supabase database used by distribution-center-db-config.js.
-- Run once as database administrator BEFORE deploying the lifecycle UI/API.
-- No data is deleted by installing this migration.
begin;
-- A new registered product must not link to a missing or another member's archive.
-- Prevents a concurrent registration from recreating a dangling link after deletion.
create or replace function public.dcenter_archive_binding_guard_v574()
returns trigger language plpgsql security invoker set search_path = pg_catalog, public as $$
declare aid text;
begin
 aid := nullif(new.details->>'archive_id','');
 if aid is null then return new; end if;
 if tg_op = 'UPDATE' then
   if new.details->>'archive_id' is not distinct from old.details->>'archive_id'
      and new.seller_id is not distinct from old.seller_id
      and new.country is not distinct from old.country then return new; end if;
 end if;
 perform 1 from public.dcenter_review_archive_v60 a where a.id::text=aid
   and a.member_id::text=new.seller_id::text and a.country=new.country for key share;
 if not found then raise exception 'archive_binding_missing' using errcode='23503'; end if;
 return new;
end; $$;
drop trigger if exists dcenter_archive_binding_guard_v574 on public.dcenter_products;
create trigger dcenter_archive_binding_guard_v574 before insert or update of details,seller_id,country
 on public.dcenter_products for each row execute function public.dcenter_archive_binding_guard_v574();
-- Refuse every live FK dependency, including cascade references; never delete dependent history.
create or replace function public.dcenter_lifecycle_refs_guard_v574(p_parent regclass,p_key text)
returns void language plpgsql security invoker set search_path = pg_catalog, public set lock_timeout = '2000ms' as $$
declare dep record; pred text; has_ref boolean;
begin
 if p_parent not in ('public.dcenter_products'::regclass,'public.dcenter_review_archive_v60'::regclass) then raise exception 'invalid_parent_table' using errcode='22023'; end if;
 for dep in select con.oid,con.conrelid,con.conkey,con.confkey from pg_constraint con where con.contype='f' and con.confrelid=p_parent order by con.conrelid,con.oid loop
  execute format('lock table %s in share row exclusive mode',dep.conrelid::regclass);
  select string_agg(format('c.%I = t.%I',ca.attname,pa.attname),' and ' order by k.ord) into pred
   from unnest(dep.conkey,dep.confkey) with ordinality k(child_col,parent_col,ord)
   join pg_attribute ca on ca.attrelid=dep.conrelid and ca.attnum=k.child_col
   join pg_attribute pa on pa.attrelid=p_parent and pa.attnum=k.parent_col;
  if pred is null then raise exception 'dependency_schema_unconfirmed' using errcode='23503'; end if;
  execute format('select exists(select 1 from %s c join %s t on %s where t.id::text=$1)',dep.conrelid::regclass,p_parent,pred) into has_ref using p_key;
  if has_ref then raise exception 'related_history_protected' using errcode='23503'; end if;
 end loop;
end; $$;
revoke all on function public.dcenter_lifecycle_refs_guard_v574(regclass,text) from public,anon,authenticated;
grant execute on function public.dcenter_lifecycle_refs_guard_v574(regclass,text) to service_role;
-- All destructive operations use one transaction, with row/version/scope checks.
-- Existing orders, questions, published history, and unrelated evidence are never cascaded away.
create or replace function public.dcenter_product_lifecycle_v574(p_action text,p_id text,p_revision bigint,p_country text,p_actor text,p_archive_revision bigint default null)
returns table(result jsonb) language plpgsql security invoker set search_path = pg_catalog, public set lock_timeout = '2000ms' as $$
declare
 a public.dcenter_review_archive_v60%rowtype;
 p public.dcenter_products%rowtype;
 aid text;
begin
 if p_action is null or p_action not in ('archive_delete','registered_delete','registered_reserve') or p_id is null or p_country is null or p_actor is null or length(p_actor)=0 or p_revision is null or p_revision<0 then
  raise exception 'invalid_lifecycle_request' using errcode='22023'; end if;
 -- Serialize rare admin lifecycle writes with concurrent product/archive writes.
 -- The insert trigger also protects registration requests that read before this transaction.
 lock table public.dcenter_products in share row exclusive mode;
 lock table public.dcenter_review_archive_v60 in share row exclusive mode;
 if p_action='archive_delete' then
  if p_id !~ '^[a-f0-9]{64}$' then raise exception 'invalid_archive_id' using errcode='22023'; end if;
  select * into a from public.dcenter_review_archive_v60 where id::text=p_id and country=p_country and member_id::text=p_actor for update;
  if not found or a.revision is distinct from p_revision or a.pinned is distinct from false then raise exception 'archive_scope_version_or_pin' using errcode='23514'; end if;
  if exists(select 1 from public.dcenter_products where details->>'archive_id'=p_id) then raise exception 'archive_still_registered' using errcode='23503'; end if;
  perform public.dcenter_lifecycle_refs_guard_v574('public.dcenter_review_archive_v60'::regclass,p_id);
  delete from public.dcenter_review_archive_v60 where id=a.id;
  return query select jsonb_build_object('id',p_id,'country',p_country,'action',p_action,'deleted',true,'publicSnapshotConfirmed',false); return;
 end if;
 if p_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'invalid_product_id' using errcode='22023'; end if;
 select * into p from public.dcenter_products where id=p_id::uuid and country=p_country and seller_id::text=p_actor for update;
 if not found or p.revision is distinct from p_revision or p.status is null or p.status not in ('draft','withdrawn') then raise exception 'registered_scope_version_or_status' using errcode='23514'; end if;
 aid:=nullif(p.details->>'archive_id','');
 if aid is not null then
  select * into a from public.dcenter_review_archive_v60 where id::text=aid and country=p_country and member_id::text=p_actor for update;
  if not found or a.pinned is distinct from false or (p_archive_revision is not null and a.revision is distinct from p_archive_revision) then raise exception 'archive_scope_version_or_pin' using errcode='23514'; end if;
  if exists(select 1 from public.dcenter_products where details->>'archive_id'=aid and id<>p.id) then raise exception 'duplicate_archive_binding' using errcode='23503'; end if;
 elsif p_action='registered_reserve' then raise exception 'no_original_archive' using errcode='23514'; end if;
 -- Never delete a product with an order or inquiry, even if a schema permits cascades.
 lock table public.dcenter_orders,public.dcenter_questions in share row exclusive mode;
 if exists(select 1 from public.dcenter_orders where product_id::text=p_id) or exists(select 1 from public.dcenter_questions where product_id::text=p_id) then raise exception 'transaction_history_protected' using errcode='23503'; end if;
 if to_regclass('public.igdc_product_reviews_v1') is not null then
   lock table public.igdc_product_reviews_v1 in share row exclusive mode;
   if exists(select 1 from public.igdc_product_reviews_v1 where product_id::text in (p_id,'center:'||p_id)) then raise exception 'review_history_protected' using errcode='23503'; end if;
 end if;
 -- Market verification is a product-specific approval, not an order. Reset only that approval
 -- when unregistering an unused product, so a deterministic re-registration cannot inherit it.
 if to_regclass('public.igdc_center_market_evidence_v1') is not null then
   lock table public.igdc_center_market_evidence_v1 in share row exclusive mode;
   -- If any table references evidence records, conservatively refuse removal instead of cascading.
   if exists(select 1 from pg_constraint where contype='f' and confrelid='public.igdc_center_market_evidence_v1'::regclass)
      and exists(select 1 from public.igdc_center_market_evidence_v1 where product_id::text=p_id) then raise exception 'evidence_dependency_protected' using errcode='23503'; end if;
   if exists(select 1 from public.igdc_center_market_evidence_v1 where product_id::text=p_id and country is distinct from p_country) then raise exception 'evidence_scope_unconfirmed' using errcode='23503'; end if;
   delete from public.igdc_center_market_evidence_v1 where product_id::text=p_id and country=p_country;
 end if;
 perform public.dcenter_lifecycle_refs_guard_v574('public.dcenter_products'::regclass,p_id);
 delete from public.dcenter_products where id=p.id;
 if aid is not null then
   if p_action='registered_reserve' then
    update public.dcenter_review_archive_v60 set section='',record=jsonb_set(record,'{board205}','"reserve"'::jsonb,true),revision=revision+1,updated_at=now() where id=a.id;
   else perform public.dcenter_lifecycle_refs_guard_v574('public.dcenter_review_archive_v60'::regclass,aid); delete from public.dcenter_review_archive_v60 where id=a.id; end if;
 end if;
 return query select jsonb_build_object('id',p_id,'country',p_country,'action',p_action,'deleted',true,'archive_id',aid,'archive_revision',case when p_action='registered_reserve' then a.revision+1 else null end,'pool',case when p_action='registered_reserve' then 'reserve' else null end,'publicSnapshotConfirmed',false);
end; $$;
revoke all on function public.dcenter_product_lifecycle_v574(text,text,bigint,text,text,bigint) from public,anon,authenticated;
grant execute on function public.dcenter_product_lifecycle_v574(text,text,bigint,text,text,bigint) to service_role;
commit;
