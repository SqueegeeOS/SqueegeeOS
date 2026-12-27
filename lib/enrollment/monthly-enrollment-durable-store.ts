import "server-only";
import { createHash } from "node:crypto";
import { enrollmentTokenMatches, enrollmentTokenSha256 } from "./token";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  monthlySnapshotRevision, monthlyCardSetupForSignedRecord,
  type MonthlyEnrollment,
  type MonthlyRenewalStore,
} from "./monthly-enrollment-lifecycle";

const TABLE = "monthly_enrollment_signed_records";

export type MonthlySignedEvidence = {
  /** Hashes identify the exact signature and retained signed document, not a payment authorization. */
  signatureSha256: string;
  pdfSha256: string;
  signedPdfBase64: string;
};

type MutableState = Pick<MonthlyEnrollment,
  "receipt" | "checkoutSessionId" | "checkoutReservation" | "savedPaymentMethodId" | "renewalOffAt" |
  "renewalNotices" | "authorizedTermStarts" | "termEvents">;

type Row = {
  agreement_id: string;
  packet_id: string;
  signed_revision: string;
  immutable_record: Omit<MonthlyEnrollment, keyof MutableState>;
  state: MutableState;
  revision: number;
};

const mutable = (record: MonthlyEnrollment): MutableState => ({
  receipt: record.receipt, checkoutSessionId: record.checkoutSessionId,
  ...(record.checkoutReservation ? {checkoutReservation:record.checkoutReservation} : {}),
  savedPaymentMethodId: record.savedPaymentMethodId, renewalOffAt: record.renewalOffAt,
  renewalNotices: record.renewalNotices, authorizedTermStarts: record.authorizedTermStarts,
  ...(record.termEvents ? {termEvents:record.termEvents} : {}),
});
function immutable(record: MonthlyEnrollment): Row["immutable_record"] {
  const { receipt: _receipt, checkoutSessionId: _checkout, checkoutReservation: _reservation, savedPaymentMethodId: _saved,
    renewalOffAt: _off, renewalNotices: _notices, authorizedTermStarts: _terms, termEvents: _events, ...rest } = record;
  return rest;
}

function decode(row: Row, agreementId: string): MonthlyEnrollment {
  const record = { ...row.immutable_record, ...row.state };
  if (row.agreement_id !== agreementId || record.agreementId !== agreementId ||
      record.packetId !== row.packet_id || record.signedRevision !== row.signed_revision ||
      monthlySnapshotRevision(record.snapshot) !== row.signed_revision ||
      !Number.isSafeInteger(row.revision) || row.revision < 0) {
    throw new Error("Stored monthly agreement does not match its immutable signed revision.");
  }
  return record;
}

/** State transitions may be retried, so callbacks must never contain provider calls,
 * email, or any other side effects. An optimistic CAS supplies the same serialized
 * semantics as a row lock for pure transitions, including cross-process retries.
 * No state is returned as durable until the database write has committed. */
export interface MonthlyRecordCasBackend {
  read(agreementId: string): Promise<Row | null>;
  compareAndSet(agreementId: string, expectedRevision: number, state: MutableState): Promise<boolean>;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function preserveMonotonicState(prior: MonthlyEnrollment, updated: MonthlyEnrollment) {
  if (!same(immutable(prior), immutable(updated)) ||
      (prior.renewalOffAt !== null && updated.renewalOffAt !== prior.renewalOffAt) ||
      (prior.receipt !== null && !same(prior.receipt, updated.receipt)) ||
      (prior.checkoutSessionId !== null && updated.checkoutSessionId !== prior.checkoutSessionId) ||
      (prior.checkoutReservation && !same(prior.checkoutReservation,updated.checkoutReservation)) ||
      (prior.savedPaymentMethodId !== null && updated.savedPaymentMethodId !== prior.savedPaymentMethodId) ||
      !same(prior.renewalNotices, updated.renewalNotices.slice(0, prior.renewalNotices.length)) ||
      !same(prior.authorizedTermStarts, updated.authorizedTermStarts.slice(0, prior.authorizedTermStarts.length)) ||
      !same(prior.termEvents??[], (updated.termEvents??[]).slice(0,prior.termEvents?.length??0))) {
    throw new Error("Monthly agreement history or previously confirmed evidence cannot be overwritten.");
  }
}

export function buildMonthlyCasStore(backend: MonthlyRecordCasBackend): MonthlyRenewalStore {
  return {
    async withLockedRecord<T>(agreementId: string, transition: (record: MonthlyEnrollment) => { record: MonthlyEnrollment; result: T }) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const raw = await backend.read(agreementId);
        if (!raw) throw new Error("Monthly agreement not found.");
        const record = decode(raw, agreementId);
        const prior = structuredClone(record);
        const next = transition(record);
        preserveMonotonicState(prior, next.record);
        // Even a decision that leaves the state unchanged participates in CAS:
        // never report a successful decision based on a stale row.
        if (await backend.compareAndSet(agreementId, raw.revision, mutable(next.record))) {
          return next.result;
        }
      }
      throw new Error("Monthly agreement changed concurrently; retry from verified state.");
    },
  };
}

export function buildSupabaseMonthlyStore(supabase: SupabaseClient): MonthlyRenewalStore {
  return buildMonthlyCasStore({
    async read(agreementId) {
      const result = await supabase.from(TABLE)
        .select("agreement_id, packet_id, signed_revision, immutable_record, state, revision")
        .eq("agreement_id", agreementId).maybeSingle();
      if (result.error) throw new Error("Could not read the monthly agreement.");
      return (result.data as Row | null);
    },
    async compareAndSet(agreementId, expectedRevision, state) {
      const result = await supabase.from(TABLE)
        .update({ state, revision: expectedRevision + 1 })
        .eq("agreement_id", agreementId).eq("revision", expectedRevision)
        .select("revision").maybeSingle();
      if (result.error) throw new Error("Monthly agreement write could not be confirmed.");
      return result.data?.revision === expectedRevision + 1;
    },
  });
}

/** Server-only preparation. The RPC locks and revalidates the current authorized
 * packet before inserting; the same packet cannot acquire a second signed record.
 * Do not call from production until the customer-facing monthly lane is released. */
export async function persistInitialMonthlySignature(input: {
  supabase: SupabaseClient; record: MonthlyEnrollment;
  expectedPacketTokenSha256: string; presentedToken: string; evidence: MonthlySignedEvidence;
}): Promise<string> {
  const {supabase, record, evidence} = input;
  if (record.signedRevision !== monthlySnapshotRevision(record.snapshot) ||
      record.receipt !== null || record.checkoutSessionId !== null || record.checkoutReservation ||
      record.savedPaymentMethodId !== null || record.renewalOffAt !== null ||
      record.renewalNotices.length || record.authorizedTermStarts.length || record.termEvents?.length ||
      !record.snapshot.payment?.fixedInstallments ||
      record.snapshot.disclosures.cancellationSummary.includes("Owner preview only")) {
    throw new Error("Only a finalized, fresh monthly signature can be persisted.");
  }
  if (!enrollmentTokenMatches(input.presentedToken, input.expectedPacketTokenSha256) ||
      !/^acct_[A-Za-z0-9]+$/.test(record.accountId) ||
      !/^[a-f0-9]{64}$/.test(evidence.signatureSha256) ||
      !/^[a-f0-9]{64}$/.test(evidence.pdfSha256) ||
      !/^[A-Za-z0-9+/=]+$/.test(evidence.signedPdfBase64) ||
      evidence.signedPdfBase64.length > 2800000) {
    throw new Error("Monthly signature evidence or private token is invalid.");
  }
  const pdf = Buffer.from(evidence.signedPdfBase64, "base64");
  if (pdf.subarray(0,5).toString("ascii") !== "%PDF-" ||
      createHash("sha256").update(pdf).digest("hex") !== evidence.pdfSha256) {
    throw new Error("Signed document digest does not match.");
  }
  // Revalidate all twelve cents/dates, future start, provider binding and affirmative
  // renewal consent from the stored snapshot before accepting the record.
  monthlyCardSetupForSignedRecord(record, input.presentedToken, "https://www.squeegeeking.net", new Date());
  const result = await supabase.rpc("record_monthly_enrollment_signature", {
    p_packet_id: record.packetId,
    p_agreement_id: record.agreementId,
    p_expected_token_sha256: input.expectedPacketTokenSha256,
    p_presented_token_sha256: enrollmentTokenSha256(input.presentedToken),
    p_record: immutable(record),
    p_state: mutable(record),
    p_signature_sha256: evidence.signatureSha256,
    p_pdf_sha256: evidence.pdfSha256,
    p_signed_pdf_base64: evidence.signedPdfBase64,
  });
  if (result.error || result.data !== record.agreementId) {
    throw new Error("Monthly signature could not be confirmed. Reopen the latest private agreement before retrying.");
  }
  return result.data;
}
