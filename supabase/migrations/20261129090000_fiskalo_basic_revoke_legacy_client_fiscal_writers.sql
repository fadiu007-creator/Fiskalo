-- Disable the obsolete client-callable fiscal acceptance writers.
--
-- Basic sales and corrections are now persisted only through the trusted
-- Edge/API server paths after device attestation and verified ATK responses.
-- These legacy wrappers accept caller-supplied "accepted" response JSON and
-- must not remain callable by authenticated business members.
do $legacy_fiscal_writers$
declare
  signature text;
  fn regprocedure;
begin
  foreach signature in array array[
    'fiskalo_private.fiskalo_basic_record_atk_sale(uuid,uuid,bigint,text,text,text,numeric,jsonb)',
    'public.fiskalo_basic_record_atk_sale(uuid,uuid,bigint,text,text,text,numeric,jsonb)',
    'fiskalo_private.fiskalo_basic_record_atk_correction(uuid,uuid,bigint,bigint,smallint,text,text,text,numeric,jsonb)',
    'public.fiskalo_basic_record_atk_correction(uuid,uuid,bigint,bigint,smallint,text,text,text,numeric,jsonb)'
  ] loop
    fn := to_regprocedure(signature);
    if fn is not null then
      execute format(
        'revoke all on function %s from PUBLIC, anon, authenticated, service_role',
        fn
      );
      execute format(
        'comment on function %s is %L',
        fn,
        'Legacy client-callable fiscal acceptance writer disabled. Use the server-attested Basic ATK receipt/correction endpoints.'
      );
    end if;
  end loop;
end
$legacy_fiscal_writers$;
