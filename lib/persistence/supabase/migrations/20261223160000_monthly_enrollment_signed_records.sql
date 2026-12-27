-- Separate signed monthly lane. No applied migration, provider call, activation,
-- charge, or legacy membership billing change is part of the local draft.
begin;

create table public.monthly_enrollment_signed_records (
  agreement_id uuid primary key,
  packet_id uuid not null unique references public.enrollment_packets(id) on delete restrict,
  signed_revision text not null check (signed_revision ~ '^[0-9a-f]{64}$'),
  immutable_record jsonb not null check (jsonb_typeof(immutable_record) = 'object'),
  state jsonb not null check (jsonb_typeof(state) = 'object'),
  revision integer not null default 0 check (revision >= 0),
  signature_sha256 text not null check (signature_sha256 ~ '^[0-9a-f]{64}$'),
  pdf_sha256 text not null check (pdf_sha256 ~ '^[0-9a-f]{64}$'),
  signed_pdf_base64 text not null check (char_length(signed_pdf_base64) between 128 and 2800000),
  created_at timestamptz not null default now(),
  check (immutable_record->>'packetId' = packet_id::text),
  check (immutable_record->>'agreementId' = agreement_id::text),
  check (immutable_record->>'signedRevision' = signed_revision)
);

alter table public.monthly_enrollment_signed_records enable row level security;
alter table public.monthly_enrollment_signed_records force row level security;
revoke all on public.monthly_enrollment_signed_records from public, anon, authenticated, service_role;
grant select, insert on public.monthly_enrollment_signed_records to service_role;
grant update (state, revision) on public.monthly_enrollment_signed_records to service_role;

create function public.record_monthly_enrollment_signature(
  p_packet_id uuid, p_agreement_id uuid, p_expected_token_sha256 text, p_presented_token_sha256 text,
  p_record jsonb, p_state jsonb, p_signature_sha256 text,
  p_pdf_sha256 text, p_signed_pdf_base64 text
) returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
  packet public.enrollment_packets%rowtype;
  terms jsonb;
  existing uuid;
begin
  select * into packet from public.enrollment_packets
    where id = p_packet_id for update;
  if not found or packet.public_token_sha256 is distinct from p_expected_token_sha256
    or packet.public_token_sha256 is distinct from p_presented_token_sha256
    or packet.public_token_expires_at <= now()
    or packet.status <> 'signature_sent' or packet.signature_sent_at is null
    or packet.signature_provider <> 'homeatlas_native'
    or packet.sales_context <> 'remote'
    or packet.payment_rail <> 'stripe_card'
    or packet.signed_at is not null or packet.signed_agreement_id is not null
    or packet.membership_id is not null or packet.native_signature_started_at is not null
    or packet.document_snapshot is distinct from p_record->'snapshot'
    or packet.document_snapshot #>> '{payment,fixedInstallments,timezone}' is distinct from 'America/Los_Angeles'
    or coalesce(packet.document_snapshot #>> '{disclosures,cancellationSummary}', '') ilike '%owner preview only%'
    or p_record->>'signedAt' is null
    or p_record->>'signedRevision' is null
    or p_record->>'packetId' is distinct from p_packet_id::text
    or p_record->>'agreementId' is distinct from p_agreement_id::text
    or (p_record->>'signedAt')::timestamptz > now()
    or (p_record->>'signedAt')::timestamptz < packet.signature_sent_at then
    raise exception 'monthly signature requires the latest eligible private packet';
  end if;
  terms := packet.document_snapshot #> '{payment,fixedInstallments}';
  if terms is null or coalesce(terms->>'version','') not in ('fixed-12-installments-v1','annual-monthly-renewal-v1','manual-monthly-card-save-v1')
    or jsonb_array_length(terms->'payments') is distinct from 12
    or (terms->>'version' <> 'manual-monthly-card-save-v1' and terms #>> '{payments,0,date}' <= to_char(now() at time zone 'America/Los_Angeles','YYYY-MM-DD'))
    or (terms->>'version' = 'manual-monthly-card-save-v1' and (
      p_record->>'renewalConsentAt' is distinct from p_record->>'signedAt' or terms->>'autoRenew' is distinct from 'true'
      or exists (select 1 from jsonb_array_elements(terms->'payments') as p where p->>'date' is distinct from '')
    ))
    or (terms->>'version' = 'annual-monthly-renewal-v1' and
      (p_record->>'renewalConsentAt' is distinct from p_record->>'signedAt'
        or terms->>'autoRenew' is distinct from 'true'))
    or (terms->>'version' = 'fixed-12-installments-v1' and
      (p_record->>'renewalConsentAt' is not null or terms->>'autoRenew' is distinct from 'false')) then
    raise exception 'invalid monthly terms or consent';
  end if;
  if not exists (select 1 from public.agreement_document_versions
    where id = packet.msa_version_id and document_kind = 'master_service_agreement' and status = 'approved')
    or not exists (select 1 from public.agreement_document_versions
    where id = packet.service_agreement_version_id and document_kind = 'service_quote_agreement' and status = 'approved') then
    raise exception 'agreement versions must be approved';
  end if;
  select agreement_id into existing from public.monthly_enrollment_signed_records
    where packet_id = p_packet_id;
  if existing is not null then
    raise exception 'monthly signature already recorded; reconcile existing agreement';
  end if;
  if p_state is distinct from '{"receipt":null,"checkoutSessionId":null,"savedPaymentMethodId":null,"renewalOffAt":null,"renewalNotices":[],"authorizedTermStarts":[]}'::jsonb then
    raise exception 'initial state must not assert provider or receipt evidence';
  end if;
  insert into public.monthly_enrollment_signed_records
    (agreement_id, packet_id, signed_revision, immutable_record, state,
      signature_sha256, pdf_sha256, signed_pdf_base64)
  values (p_agreement_id, p_packet_id, p_record->>'signedRevision', p_record, p_state,
    p_signature_sha256, p_pdf_sha256, p_signed_pdf_base64);
  -- Claim the packet, without introducing a legacy signed agreement or
  -- membership ID, so a legacy flow cannot treat this as authorized billing.
  update public.enrollment_packets set native_signature_started_at = now()
    where id = p_packet_id;
  return p_agreement_id;
end;
$$;
revoke all on function public.record_monthly_enrollment_signature(uuid,uuid,text,text,jsonb,jsonb,text,text,text)
  from public, anon, authenticated;
grant execute on function public.record_monthly_enrollment_signature(uuid,uuid,text,text,jsonb,jsonb,text,text,text)
  to service_role;

commit;
