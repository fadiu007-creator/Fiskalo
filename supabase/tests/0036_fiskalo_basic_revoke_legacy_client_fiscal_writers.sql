-- Run after all Basic migrations through 0036 in a disposable Supabase database.
-- Legacy client-callable acceptance writers must be inert. Current receipt and
-- correction persistence stays behind service-role-only server RPCs.
begin;
do $$
declare
  signature text;
  fn regprocedure;
  receipt_writer regprocedure;
  correction_writer regprocedure;
begin
  foreach signature in array array[
    'fiskalo_private.fiskalo_basic_record_atk_sale(uuid,uuid,bigint,text,text,text,numeric,jsonb)',
    'public.fiskalo_basic_record_atk_sale(uuid,uuid,bigint,text,text,text,numeric,jsonb)',
    'fiskalo_private.fiskalo_basic_record_atk_correction(uuid,uuid,bigint,bigint,smallint,text,text,text,numeric,jsonb)',
    'public.fiskalo_basic_record_atk_correction(uuid,uuid,bigint,bigint,smallint,text,text,text,numeric,jsonb)'
  ] loop
    fn := to_regprocedure(signature);
    if fn is null then
      raise exception 'Expected legacy fiscal writer is missing: %', signature;
    end if;
    if has_function_privilege('anon', fn, 'EXECUTE') or
       has_function_privilege('authenticated', fn, 'EXECUTE') or
       has_function_privilege('service_role', fn, 'EXECUTE') then
      raise exception 'Legacy client-callable fiscal writer remains executable: %', signature;
    end if;
  end loop;

  receipt_writer := to_regprocedure(
    'public.fiskalo_basic_server_record_atk_receipt_v2(uuid,uuid,uuid,uuid,bigint,text,text,text,numeric,jsonb,text,text,text,text,bigint,timestamp with time zone,text)'
  );
  if receipt_writer is null or
     not has_function_privilege('service_role', receipt_writer, 'EXECUTE') or
     has_function_privilege('authenticated', receipt_writer, 'EXECUTE') or
     has_function_privilege('anon', receipt_writer, 'EXECUTE') then
    raise exception 'Trusted ATK receipt writer must remain service-role-only';
  end if;

  select p.oid::regprocedure into correction_writer
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'fiskalo_basic_server_record_atk_correction_v2'
  limit 1;
  if correction_writer is null or
     not has_function_privilege('service_role', correction_writer, 'EXECUTE') or
     has_function_privilege('authenticated', correction_writer, 'EXECUTE') or
     has_function_privilege('anon', correction_writer, 'EXECUTE') then
    raise exception 'Trusted ATK correction writer must remain service-role-only';
  end if;
end
$$;
rollback;
