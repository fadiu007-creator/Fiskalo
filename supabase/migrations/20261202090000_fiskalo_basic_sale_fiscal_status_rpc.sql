-- Minimal authenticated recovery read for Basic sale fiscal status.
-- The transaction ID is returned as text so uint64 values are never rounded by JSON/JS.
-- This does not expose signed payloads, signatures, ATK response bodies or other evidence.
create or replace function public.fiskalo_basic_get_sale_fiscal_status(
  p_business_id uuid,
  p_sale_id uuid
) returns table (
  document_type smallint,
  submission_state text,
  atk_transaction_id text,
  nui_kf text,
  daily_number bigint,
  offline_issued_at timestamptz,
  recovery_deadline_at timestamptz,
  qr_svg_base64 text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if p_business_id is null or p_sale_id is null then
    raise exception 'Business and sale identity are required';
  end if;
  if not exists (
    select 1 from public.fiskalo_basic_members m
    where m.business_id=p_business_id and m.user_id=auth.uid()
  ) then
    raise exception 'Not a member of this business';
  end if;
  if not exists (
    select 1 from public.fiskalo_basic_sales s
    where s.id=p_sale_id and s.business_id=p_business_id
  ) then
    raise exception 'Sale does not belong to this business';
  end if;

  return query
  select
    d.document_type,
    d.submission_state,
    d.atk_transaction_id::text,
    d.nui_kf,
    d.daily_number,
    d.offline_issued_at,
    d.recovery_deadline_at,
    d.qr_svg_base64
  from public.fiskalo_basic_fiscal_documents d
  where d.business_id=p_business_id
    and d.sale_id=p_sale_id
    and d.document_type=1;
end;
$$;

revoke all on function public.fiskalo_basic_get_sale_fiscal_status(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.fiskalo_basic_get_sale_fiscal_status(uuid,uuid)
  to authenticated;
