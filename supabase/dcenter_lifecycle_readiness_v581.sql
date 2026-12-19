-- READ ONLY: inspect the same Supabase database used by distribution-center-db-config.js.
-- This query never installs the migration, deletes rows, or invokes a lifecycle RPC.
-- All checks must be true before testing destructive lifecycle operations in staging.
with objects as (
  select
    to_regclass('public.dcenter_products') as products,
    to_regclass('public.dcenter_review_archive_v60') as archive,
    to_regclass('public.dcenter_orders') as orders,
    to_regclass('public.dcenter_questions') as questions,
    to_regprocedure('public.dcenter_product_lifecycle_v574(text,text,bigint,text,text,bigint)') as lifecycle,
    to_regprocedure('public.dcenter_lifecycle_refs_guard_v574(regclass,text)') as refs_guard,
    to_regprocedure('public.dcenter_archive_binding_guard_v574()') as binding_guard
),
checks as (
  select 'required_tables' as check_name,
         products is not null and archive is not null and orders is not null and questions is not null as ready
  from objects
  union all
  select 'required_functions', lifecycle is not null and refs_guard is not null and binding_guard is not null from objects
  union all
  select 'archive_binding_trigger', exists (
    select 1 from pg_catalog.pg_trigger t
    where t.tgrelid = products and t.tgfoid = binding_guard
      and t.tgname = 'dcenter_archive_binding_guard_v574'
      and not t.tgisinternal and t.tgenabled in ('O','A')
  ) from objects
  union all
  select 'service_role_execute', coalesce(
    pg_catalog.has_function_privilege('service_role', lifecycle::oid, 'EXECUTE')
    and pg_catalog.has_function_privilege('service_role', refs_guard::oid, 'EXECUTE'), false
  ) from objects
  union all
  select 'anon_authenticated_execute_blocked', coalesce(
    not pg_catalog.has_function_privilege('anon', lifecycle::oid, 'EXECUTE')
    and not pg_catalog.has_function_privilege('authenticated', lifecycle::oid, 'EXECUTE')
    and not pg_catalog.has_function_privilege('anon', refs_guard::oid, 'EXECUTE')
    and not pg_catalog.has_function_privilege('authenticated', refs_guard::oid, 'EXECUTE'), false
  ) from objects
  union all
  select 'security_invoker', (
    select count(*) = 2 from pg_catalog.pg_proc p
    where p.oid in (lifecycle::oid, refs_guard::oid) and not p.prosecdef
  ) from objects
)
select check_name, ready, bool_and(ready) over () as all_ready
from checks order by check_name;
