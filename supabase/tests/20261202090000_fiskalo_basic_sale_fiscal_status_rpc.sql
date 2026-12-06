begin;
do $test$
declare
  v_owner uuid := 'a1000000-0000-4000-8000-000000000001';
  v_cashier uuid := 'a1000000-0000-4000-8000-000000000002';
  v_other_owner uuid := 'a1000000-0000-4000-8000-000000000003';
  v_business uuid := 'b1000000-0000-4000-8000-000000000001';
  v_other_business uuid := 'b1000000-0000-4000-8000-000000000002';
  v_pos uuid := 'c1000000-0000-4000-8000-000000000001';
  v_sale uuid := 'd1000000-0000-4000-8000-000000000001';
  v_transaction_id text;
  v_count integer;
  v_function regprocedure;
begin
  insert into auth.users(id,email) values
    (v_owner,'basic-retry-owner@example.invalid'),
    (v_cashier,'basic-retry-cashier@example.invalid'),
    (v_other_owner,'basic-retry-other@example.invalid');

  insert into public.fiskalo_basic_businesses(id,name,nui,created_by) values
    (v_business,'Retry Test Business','100000001',v_owner),
    (v_other_business,'Other Test Business','100000002',v_other_owner);

  insert into public.fiskalo_basic_members(business_id,user_id,role,operator_name,operator_identifier) values
    (v_business,v_owner,'owner','Test Owner','TEST-OWNER-001'),
    (v_business,v_cashier,'cashier','Test Cashier','TEST-CASHIER-001'),
    (v_other_business,v_other_owner,'owner','Other Owner','TEST-OTHER-001');

  insert into public.fiskalo_basic_pos(id,business_id,label,location,branch_id,pos_id,fiscalization_number)
  values(v_pos,v_business,'Test POS','Test address',1,1,'TEST-FISCALIZATION-CODE');

  insert into public.fiskalo_basic_sales(
    id,business_id,pos_id,coupon_id,operator_id,subtotal,vat_total,total,payment_method
  ) values(v_sale,v_business,v_pos,990001,v_owner,100.00,18.00,118.00,'cash');

  insert into public.fiskalo_basic_fiscal_documents(
    business_id,sale_id,coupon_id,idempotency_key,document_type,signed_payload,signature,
    atk_transaction_id,submission_state,nui_kf,daily_number,qr_svg_base64
  ) values(
    v_business,v_sale,990001,'basic-retry-test:990001',1,'signed-payload','signature',
    18446744073709551614,'accepted','ABCDEFGHIJKLMNOP',1,'PHN2Zy8+'
  );

  v_function:=to_regprocedure('public.fiskalo_basic_get_sale_fiscal_status(uuid,uuid)');
  if v_function is null then raise exception 'Sale fiscal status RPC is missing'; end if;
  if not has_function_privilege('authenticated',v_function,'EXECUTE') then
    raise exception 'Authenticated members must be able to recover their own sale status';
  end if;
  if has_function_privilege('anon',v_function,'EXECUTE') or
     has_function_privilege('service_role',v_function,'EXECUTE') then
    raise exception 'Sale fiscal status RPC must not be public, anonymous or service-role callable';
  end if;
  if position('atk_transaction_id text' in pg_get_function_result(v_function))=0 then
    raise exception 'ATK uint64 transaction ID must be returned as text';
  end if;
  if exists (
    select 1 from pg_proc p
    where p.oid=v_function and (not p.prosecdef or
      not coalesce(p.proconfig,array[]::text[]) @> array['search_path=""'])
  ) then
    raise exception 'Sale fiscal status RPC must be SECURITY DEFINER with an empty search_path';
  end if;

  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  select count(*),max(status.atk_transaction_id)
    into v_count,v_transaction_id
  from public.fiskalo_basic_get_sale_fiscal_status(v_business,v_sale) status;
  if v_count<>1 or v_transaction_id<>'18446744073709551614' then
    raise exception 'Owner could not recover the exact accepted uint64 transaction ID';
  end if;

  perform set_config('request.jwt.claim.sub',v_cashier::text,true);
  select count(*) into v_count
  from public.fiskalo_basic_get_sale_fiscal_status(v_business,v_sale);
  if v_count<>1 then raise exception 'Cashier could not recover an accepted receipt for their business'; end if;

  perform set_config('request.jwt.claim.sub',v_other_owner::text,true);
  begin
    perform 1 from public.fiskalo_basic_get_sale_fiscal_status(v_business,v_sale);
    raise exception 'Cross-tenant caller unexpectedly received fiscal status';
  exception when others then
    if sqlerrm not like 'Not a member of this business%' then raise; end if;
  end;

  perform set_config('request.jwt.claim.sub','',true);
  begin
    perform 1 from public.fiskalo_basic_get_sale_fiscal_status(v_business,v_sale);
    raise exception 'Unauthenticated caller unexpectedly received fiscal status';
  exception when others then
    if sqlerrm<>'Authentication required' then raise; end if;
  end;
end
$test$;
rollback;
