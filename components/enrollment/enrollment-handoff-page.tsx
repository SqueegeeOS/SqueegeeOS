"use client";

import { useEffect, useState } from "react";
import type { PublicEnrollmentStatus } from "@/lib/enrollment/public-status";
import type { PublicEnrollmentAgreementSummary } from "@/lib/enrollment/public-agreement-summary";
import { AgreementSignaturePad } from "@/components/agreement/agreement-signature-pad";

export interface MonthlyReviewTerms {
  payments: Array<{ date: string | null; amountCents: number }>;
  billingConsent: string;
  renewalSummary?: string;
  manualCardSave?: boolean;
}

function money(cents: number, exact = false): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: exact ? 2 : 0,
    maximumFractionDigits: exact ? 2 : 0,
  }).format(cents / 100);
}
function Step({
  label,
  detail,
  state,
}: {
  label: string;
  detail: string;
  state: "done" | "current" | "next";
}) {
  return (
    <li className="grid grid-cols-[2rem_1fr] gap-3">
      <span
        className={`flex h-8 w-8 items-center justify-center rounded-full border text-xs font-semibold ${
          state === "done"
            ? "border-emerald-300/40 bg-emerald-300/15 text-emerald-100"
            : state === "current"
              ? "border-[#b8cdbf]/45 bg-[#b8cdbf]/10 text-[#dce9e1] shadow-[0_0_24px_rgba(184,205,191,0.10)]"
              : "border-white/10 bg-white/[0.03] text-white/30"
        }`}
      >
        {state === "done" ? "✓" : "•"}
      </span>
      <span className="pb-5">
        <strong className="block text-sm font-medium text-white/90">{label}</strong>
        <span className="mt-1 block text-xs leading-relaxed text-white/45">{detail}</span>
      </span>
    </li>
  );
}

function AgreementSummary({
  agreement,
  monthlyReview,
}: {
  agreement: PublicEnrollmentAgreementSummary;
  monthlyReview?: MonthlyReviewTerms;
}) {
  return (
    <section
      aria-labelledby="agreement-summary-heading"
      className="mt-8 overflow-hidden rounded-[1.65rem] border border-white/[0.09] bg-black/15"
    >
      <div className="border-b border-white/[0.08] p-5 sm:p-6">
        <p className="text-[9px] font-semibold uppercase tracking-[0.18em] text-[#b8cdbf]/75">
          Your agreement, at a glance
        </p>
        <div className="mt-3 flex items-end justify-between gap-4">
          <div>
            <h2
              id="agreement-summary-heading"
              className="font-serif text-3xl font-light text-white"
            >
              {monthlyReview ? money(agreement.annualTotalCents, true) : money(agreement.annualTotalCents)}
            </h2>
            <p className="mt-1 text-xs text-white/42">{monthlyReview ? "Total first-term plan price" : "Base annual plan"}</p>
          </div>
          <span className="rounded-full border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 text-[10px] text-white/55">
            {agreement.visitsPerYear} planned visits
          </span>
        </div>
        {agreement.planSummary ? (
          <p className="mt-4 text-xs leading-relaxed text-white/48">
            {agreement.planSummary}
          </p>
        ) : null}
      </div>

      <ol className="divide-y divide-white/[0.07]">
        {agreement.visits.map((visit) => (
          <li
            key={`${visit.label}-${visit.timing}`}
            className="grid gap-3 p-5 sm:grid-cols-[1fr_auto] sm:items-center sm:px-6"
          >
            <div>
              <p className="text-sm font-medium text-white/90">{visit.label}</p>
              <p className="mt-1 text-[11px] text-white/35">{visit.timing}</p>
              <p className="mt-2 text-xs leading-relaxed text-white/52">
                {visit.includedServices.length > 0
                  ? visit.includedServices.join(" · ")
                  : "Custom service scope"}
              </p>
              {monthlyReview && visit.notes ? (
                <p className="mt-2 whitespace-pre-line text-xs text-white/60">{visit.notes}</p>
              ) : null}
            </div>
            <div className="text-right"><strong className="font-serif text-2xl font-light text-[#d9d0bf]">
              {money(visit.priceCents, Boolean(monthlyReview))}
            </strong>{monthlyReview?.manualCardSave ? <p className="text-[10px] text-white/42">Service value · included</p> : null}</div>
          </li>
        ))}
      </ol>

      {agreement.optionalAddOns.length > 0 ? (
        <div className="border-t border-white/[0.08] bg-white/[0.025] p-5 sm:px-6">
          <p className="text-[9px] font-semibold uppercase tracking-[0.18em] text-white/35">
            Optional · not included in the annual plan
          </p>
          <ul className="mt-3 space-y-2">
            {agreement.optionalAddOns.map((addOn) => (
              <li
                key={addOn.label}
                className="flex items-start justify-between gap-4 text-xs leading-relaxed text-white/55"
              >
                <span>{addOn.label}</span>
                <span className="shrink-0 text-[#d9d0bf]/80">
                  {addOn.priceCents === null
                    ? "By request"
                    : `+${money(addOn.priceCents)}`}
                </span>
              </li>
            ))}
          </ul>
          {agreement.customerChoiceNote ? (
            <p className="mt-3 text-[10px] leading-relaxed text-white/30">
              {agreement.customerChoiceNote}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="border-t border-white/[0.08] px-5 py-4 sm:px-6">
        <p className="text-[9px] font-semibold uppercase tracking-[0.18em] text-white/30">
          Payment
        </p>
        <p className="mt-2 text-xs leading-relaxed text-white/48">
          {agreement.paymentSummary}
        </p>
        {monthlyReview ? (
          <>
            {monthlyReview.payments[0]?.date === null ? (
              <p className="mt-3 text-sm text-white/80">{monthlyReview.manualCardSave ? "First payment date: To be agreed before billing starts." : "First payment date: To be agreed before signing."}</p>
            ) : null}
            <ol className="mt-3 grid gap-2 text-xs text-white/70 sm:grid-cols-2">
              {monthlyReview.payments.map((payment, index) => (
                <li key={index}>{payment.date ?? `Payment ${index + 1}`} · {money(payment.amountCents, true)}</li>
              ))}
            </ol>
            <p className="mt-3 text-xs leading-relaxed text-white/60">{monthlyReview.billingConsent}</p>
            {monthlyReview.renewalSummary ? (
              <div className="mt-4 rounded-2xl border border-amber-100/30 bg-amber-100/10 p-4 text-sm leading-relaxed text-amber-50">
                <strong className="mb-1 block">Automatic annual renewal</strong>
                {monthlyReview.renewalSummary}
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </section>
  );
}

export function EnrollmentHandoffPage({
  token,
  initialStatus,
  paymentResult,
  signingResult,
  previewMode = false,
  monthlyReview: proposedReview,
  previewAgreementHref,
}: {
  token: string;
  initialStatus: PublicEnrollmentStatus;
  paymentResult?: string | null;
  signingResult?: string | null;
  previewMode?: boolean;
  previewAgreementHref?: string;
  monthlyReview?: MonthlyReviewTerms;
}) {
  const monthlyReview = (previewMode ? proposedReview : undefined) ?? initialStatus.agreementSummary?.fixedInstallments;
  const Container = previewMode && monthlyReview ? "div" : "main";
  const [status, setStatus] = useState(initialStatus);
  const [startingSignature, setStartingSignature] = useState(false);
  const [signatureError, setSignatureError] = useState<string | null>(null);
  const [signatureDataUrl, setSignatureDataUrl] = useState("");
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [renewalAccepted, setRenewalAccepted] = useState(false);
  const renewalPreview = Boolean(monthlyReview?.renewalSummary);
  const [smsReminderOptIn, setSmsReminderOptIn] = useState(false);
  const [reminderPhone, setReminderPhone] = useState("");
  const [previewComplete, setPreviewComplete] = useState(false);

  function safeStripeCheckout(value: unknown): string | null {
    if (typeof value !== "string") return null;
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" || url.hostname !== "checkout.stripe.com") {
        return null;
      }
      return url.href;
    } catch {
      return null;
    }
  }

  async function resumeManualMonthlyCard() {
    if(!status.manualMonthlyRevision || startingSignature) return;
    setStartingSignature(true);setSignatureError(null);
    try {
      const response=await fetch(`/api/enrollment/${encodeURIComponent(token)}/native-signature`,{
        method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action:"resume_manual_monthly",presentedRevision:status.manualMonthlyRevision})});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error??"Unable to resume secure card setup.");
      const url=safeStripeCheckout(result.paymentUrl);
      if(url)window.location.assign(url);
      else window.location.reload();
    } catch(error) {setSignatureError(error instanceof Error?error.message:"Unable to resume card setup.");}
    finally {setStartingSignature(false);}
  }
  async function startSignature() {
    if (previewMode || startingSignature) return;
    setStartingSignature(true);
    setSignatureError(null);
    try {
      const response = await fetch(
        `/api/enrollment/${encodeURIComponent(token)}/signing`,
        { method: "POST", cache: "no-store" },
      );
      const result = (await response.json().catch(() => null)) as {
        url?: unknown;
        error?: unknown;
      } | null;
      if (!response.ok || typeof result?.url !== "string") {
        throw new Error(
          typeof result?.error === "string"
            ? result.error
            : "The secure signing window could not open.",
        );
      }
      window.location.assign(result.url);
    } catch (error) {
      setSignatureError(
        error instanceof Error
          ? error.message
          : "The secure signing window could not open.",
      );
      setStartingSignature(false);
    }
  }

  async function submitNativeSignature() {
    if (startingSignature || !signatureDataUrl || !consentAccepted || (renewalPreview && !renewalAccepted)) return;
    setStartingSignature(true);
    setSignatureError(null);
    if (previewMode) {
      window.setTimeout(() => {
        setPreviewComplete(true);
        setStartingSignature(false);
      }, 450);
      return;
    }
    try {
      const response = await fetch(
        `/api/enrollment/${encodeURIComponent(token)}/native-signature`,
        {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            signatureDataUrl,
            consent: true,
            acceptedAnnualRenewal: renewalAccepted,
            presentedRevision: status.manualMonthlyRevision,
            smsReminderOptIn,
            reminderPhone: status.reminderPhoneLast4 ? undefined : reminderPhone,
          }),
        },
      );
      const result = (await response.json().catch(() => null)) as {
        error?: unknown;
        paymentUrl?: unknown;
      } | null;
      if (!response.ok) {
        throw new Error(
          typeof result?.error === "string"
            ? result.error
            : "Your signature could not be safely recorded.",
        );
      }
      const paymentUrl = safeStripeCheckout(result?.paymentUrl);
      if (paymentUrl && status.paymentRail !== "manual_cash_check") {
        setStatus((previous) => ({
          ...previous,
          status: "payment_sent",
          agreementComplete: true,
          signingAvailable: false,
          paymentUrl,
        }));
        return;
      }
      const statusResponse = await fetch(
        `/api/enrollment/${encodeURIComponent(token)}`,
        { cache: "no-store" },
      );
      if (statusResponse.ok) {
        setStatus((await statusResponse.json()) as PublicEnrollmentStatus);
      }
    } catch (error) {
      setSignatureError(
        error instanceof Error
          ? error.message
          : "Your signature could not be safely recorded.",
      );
    } finally {
      setStartingSignature(false);
    }
  }

  useEffect(() => {
    if (
      previewMode ||
      (paymentResult !== "success" && signingResult !== "returned") ||
      status.status === "portal_ready"
    ) {
      return;
    }
    let attempts = 0;
    const interval = window.setInterval(async () => {
      attempts += 1;
      try {
        const response = await fetch(`/api/enrollment/${encodeURIComponent(token)}`, {
          cache: "no-store",
        });
        if (response.ok) {
          const next = (await response.json()) as PublicEnrollmentStatus;
          setStatus(next);
          if (next.status === "portal_ready") window.clearInterval(interval);
        }
      } catch {
        // Stripe's verified webhook remains the source of truth. A temporary
        // browser/network miss simply leaves this calm progress state visible.
      }
      if (attempts >= 20) window.clearInterval(interval);
    }, 3000);
    return () => window.clearInterval(interval);
  }, [paymentResult, previewMode, signingResult, status.status, token]);

  const agreementState = status.agreementComplete ? "done" : "current";
  const paymentState = status.paymentComplete
    ? "done"
    : status.agreementComplete
      ? "current"
      : "next";
  const portalState = status.portalUrl
    ? "done"
    : status.paymentComplete
      ? "current"
      : "next";
  const manualPayment = status.paymentRail === "manual_cash_check";
  const nativeSigning = status.signatureProvider === "homeatlas_native";
  const stripeUrl = safeStripeCheckout(status.paymentUrl);
  const cardStep = !manualPayment && !status.paymentComplete &&
    (status.agreementComplete || (previewMode && previewComplete));
  const confirmingCard = paymentResult === "success" && !previewMode && !status.paymentComplete;

  useEffect(() => {
    if (cardStep && !initialStatus.agreementComplete) {
      document.getElementById("card-step-heading")?.focus();
    }
  }, [cardStep, initialStatus.agreementComplete]);

  return (
    <Container className="relative min-h-dvh overflow-hidden bg-[#08100c] px-5 pb-10 pt-20 text-[#f6f1e7] sm:px-8 sm:py-16">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_5%,rgba(45,97,66,0.34),transparent_35%),radial-gradient(circle_at_90%_90%,rgba(184,205,191,0.09),transparent_32%)]" />
      <div className="relative mx-auto max-w-xl">
        <header className="mb-8 flex items-center justify-between">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.24em] text-[#b8cdbf]/80">
              HomeAtlas handoff
            </p>
            <p className="mt-2 text-xs text-white/35">Powered by SqueegeeKing</p>
          </div>
          <span className="rounded-full border border-emerald-300/15 bg-emerald-300/[0.06] px-3 py-1.5 text-[10px] uppercase tracking-[0.14em] text-emerald-100/75">
            {previewMode ? "Private-link preview" : "Private link"}
          </span>
        </header>

        <section className="rounded-[2rem] border border-white/[0.09] bg-white/[0.045] p-6 shadow-[0_28px_90px_rgba(0,0,0,0.34)] backdrop-blur-xl sm:p-9">
          {previewMode ? (
            <div className="mb-6 rounded-2xl border border-[#b8cdbf]/25 bg-[#b8cdbf]/[0.07] px-4 py-3 text-xs leading-relaxed text-[#dce9e1]">
              Owner test. It feels like the real customer flow, but this copy records nothing and creates no charge.
            </div>
          ) : null}
          <p className="text-sm text-[#b8cdbf]">Hey {status.customerFirstName}.</p>
          {status.manualMonthlyRevision && status.paymentComplete ? (
            <div className="mt-4 rounded-2xl border border-emerald-300/30 bg-emerald-300/[0.08] p-5">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-100">Agreement signed · Card saved</p>
              <h1 className="mt-2 font-serif text-3xl text-white">You&apos;re all set.</h1>
              <p className="mt-3 text-sm leading-relaxed text-white/80">No payment was collected and no subscription has started. We&apos;ll coordinate your first service and billing date with you.</p>
            </div>
          ) : cardStep ? (
            <section aria-labelledby="card-step-heading" className="mt-4 rounded-2xl border border-emerald-300/30 bg-emerald-300/[0.08] p-5">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-100">Step 2 of 2 · Agreement signed</p>
              <h1 id="card-step-heading" tabIndex={-1} className="mt-2 font-serif text-3xl text-white">
                {confirmingCard ? "Confirming your card…" : "Add your card to finish enrollment"}
              </h1>
              <p className="mt-3 text-sm leading-relaxed text-white/80">
                {confirmingCard
                  ? "We’re waiting for Stripe to confirm your saved card. You don’t need to sign again."
                  : previewMode && monthlyReview ? "This is the preview of card setup. No signature or card is saved here."
                  : status.manualMonthlyRevision ? "Your signature is saved. Add your card securely; your first payment date and subscription are arranged separately. Nothing is charged today."
                  : "Your signature is saved. Your plan isn’t active until you save a card on Stripe. You won’t be charged for adding it."}
              </p>
              {!confirmingCard && stripeUrl && !previewMode ? (
                <a href={stripeUrl} className="mt-5 flex min-h-14 w-full items-center justify-center rounded-xl bg-[#f4efe6] px-4 text-center text-sm font-bold text-[#173f32] hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8cdbf]">
                  Add my card securely
                </a>
              ) : previewMode ? (
                <button type="button" disabled className="mt-5 min-h-14 w-full rounded-xl bg-[#f4efe6] px-4 text-sm font-bold text-[#173f32]">
                  Add my card securely (preview only)
                </button>
              ) : !confirmingCard && status.manualMonthlyRevision ? (
                <button type="button" disabled={startingSignature} onClick={resumeManualMonthlyCard} className="mt-5 min-h-14 w-full rounded-xl bg-[#f4efe6] px-4 text-sm font-bold text-[#173f32]">{startingSignature?"Opening Stripe…":"Continue to secure card setup"}</button>
              ) : !confirmingCard ? (
                <p role="status" className="mt-4 text-sm leading-relaxed text-white/80">
                  Your card setup link is unavailable or has expired. Reply to your SqueegeeKing enrollment email for a fresh link. No need to sign again.
                </p>
              ) : null}
            </section>
          ) : (
          <h1 className="mt-3 font-serif text-4xl font-light leading-[1.05] sm:text-5xl">
            Your home-care plan is ready.
          </h1>
          )}
          <p className="mt-5 text-sm leading-relaxed text-white/52">
            {status.propertyAddress} · {status.planName} · {status.cadence}
          </p>

          {status.agreementSummary && nativeSigning ? (
            <div className="mt-8 rounded-[1.65rem] border border-white/[0.09] bg-black/15 p-5 sm:p-6">
              <div className="flex items-end justify-between gap-5">
                <div>
                  <p className="text-[9px] font-semibold uppercase tracking-[0.18em] text-[#b8cdbf]/75">
                    Your plan
                  </p>
                  <p className="mt-2 font-serif text-3xl font-light text-white">
                    {monthlyReview?.manualCardSave ? money(monthlyReview.payments[0]!.amountCents,true) : money(status.recurringVisitPriceCents)}
                  </p>
                  <p className="mt-1 text-xs text-white/42">{monthlyReview?.manualCardSave ? "monthly · final installment shown below" : "per planned visit"}</p>
                </div>
                <span className="rounded-full border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 text-[10px] text-white/55">
                  {status.agreementSummary.visitsPerYear} visits
                </span>
              </div>
              <p className="mt-4 text-xs leading-relaxed text-white/52">
                {status.agreementSummary.planSummary}
              </p>
              <details open={monthlyReview?.manualCardSave || undefined} className="group mt-5 border-t border-white/[0.08] pt-4">
                <summary className="cursor-pointer list-none text-xs font-semibold text-[#d9d0bf] marker:content-none">
                  <span className="group-open:hidden">View annual plan details</span>
                  <span className="hidden group-open:inline">Hide annual plan details</span>
                </summary>
                <AgreementSummary agreement={status.agreementSummary} monthlyReview={monthlyReview} />
              </details>
            </div>
          ) : status.agreementSummary ? (
            <AgreementSummary agreement={status.agreementSummary} monthlyReview={monthlyReview} />
          ) : (
            <div className="mt-7 grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-white/[0.08] bg-black/15 p-4">
                <span className="text-[9px] uppercase tracking-[0.16em] text-white/35">First visit</span>
                <strong className="mt-2 block font-serif text-2xl font-light">{money(status.firstVisitPriceCents)}</strong>
              </div>
              <div className="rounded-2xl border border-white/[0.08] bg-black/15 p-4">
                <span className="text-[9px] uppercase tracking-[0.16em] text-white/35">Continuing visits</span>
                <strong className="mt-2 block font-serif text-2xl font-light">{money(status.recurringVisitPriceCents)}</strong>
              </div>
            </div>
          )}

          {!nativeSigning && !cardStep && !status.manualMonthlyRevision ? <ol className="mt-8">
            <Step
              label="Clear agreement"
              detail={
                previewMode
                  ? `A real private link would securely open Michael's DocuSign agreement and send completion proof to ${status.maskedEmail}.`
                  : status.agreementComplete
                    ? "Your DocuSign packet is complete and safely on file."
                    : `Review the plan here, then sign securely with DocuSign. Completion proof will be sent to ${status.maskedEmail}.`
              }
              state={agreementState}
            />
            <Step
              label={manualPayment ? "Cash/check arrangement" : "Secure card setup"}
              detail={
                manualPayment
                  ? status.paymentComplete
                    ? "Your owner-approved cash/check account is recorded. No automatic card charge is enabled."
                    : "HomeAtlas is recording the approved cash/check arrangement without creating a card setup."
                  : status.paymentComplete
                    ? "Stripe confirmed your saved payment method. No card number lives in HomeAtlas."
                    : "A separate Stripe page keeps payment details out of the agreement and off our servers."
              }
              state={paymentState}
            />
            <Step
              label="Your home, remembered"
              detail={status.portalUrl ? "Your private HomeAtlas portal is ready." : "Photos, visits, notes, care choices, and the next appointment will live together here."}
              state={portalState}
            />
          </ol> : null}

          {nativeSigning && !status.agreementComplete && !previewComplete ? (
            <section className="mt-8 border-t border-white/[0.08] pt-7" aria-labelledby="signature-heading">
              {previewMode && monthlyReview && !previewAgreementHref ? (
                <p className="mb-7 rounded-2xl border border-[#b8cdbf]/30 px-4 py-3 text-sm">
                  Draft only. A final agreement PDF is not available for monthly installments.
                </p>
              ) : previewMode && !previewAgreementHref ? (
                <div className="mb-7 rounded-2xl border border-[#b8cdbf]/30 bg-[#b8cdbf]/[0.08] px-4 py-3 text-sm text-[#e6eee8]">
                  View agreement PDF <span className="block text-xs text-white/45">Opens the exact plan PDF on a real private link.</span>
                </div>
              ) : (
                <a
                  href={previewMode ? previewAgreementHref : `/api/enrollment/${encodeURIComponent(token)}/agreement`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mb-7 flex min-h-12 items-center justify-between gap-3 rounded-2xl border border-[#b8cdbf]/30 bg-[#b8cdbf]/[0.08] px-4 text-sm font-semibold text-[#e6eee8] transition-colors hover:bg-[#b8cdbf]/[0.15] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8cdbf]"
                >
                  <span>View agreement PDF</span>
                  <span aria-hidden="true">↗</span>
                </a>
              )}
              <p className="text-[9px] font-semibold uppercase tracking-[0.2em] text-[#b8cdbf]/75">
                {manualPayment ? "Agreement" : "Step 1 of 2"}
              </p>
              <h2 id="signature-heading" className="mt-2 font-serif text-3xl font-light text-white">
                Sign here.
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-white/48">
                {manualPayment
                  ? "Draw your signature in the white box."
                  : "Draw your signature in the white box. Next, you’ll save a card securely on Stripe to finish enrollment."}
              </p>
              <div className="mt-5">
                <AgreementSignaturePad
                  onSigned={setSignatureDataUrl}
                  onCleared={() => setSignatureDataUrl("")}
                  disabled={startingSignature || previewComplete}
                />
              </div>
              <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4 text-xs leading-relaxed text-white/58">
                <input
                  type="checkbox"
                  checked={consentAccepted}
                  onChange={(event) => setConsentAccepted(event.target.checked)}
                  disabled={startingSignature || previewComplete}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#173f32]"
                />
                <span>{monthlyReview && previewMode ? "Simulate reviewing the proposed monthly terms and consenting to sign electronically." : "I have had the opportunity to review the agreement PDF, agree to this home-care plan, and consent to sign electronically."}</span>
              </label>
              {renewalPreview ? (
                <label className="mt-3 flex items-start gap-3 rounded-2xl border border-amber-100/30 bg-amber-100/10 p-4 text-sm text-amber-50">
                  <input type="checkbox" checked={renewalAccepted}
                    onChange={(event) => setRenewalAccepted(event.target.checked)}
                    disabled={startingSignature || previewComplete} className="mt-1 h-4 w-4 shrink-0" />
                  <span>I agree to automatic annual renewal. {monthlyReview?.renewalSummary}</span>
                </label>
              ) : null}
              <div className="mt-3 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4 text-xs leading-relaxed text-white/58">
                <label className="flex cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    checked={smsReminderOptIn}
                    onChange={(event) => setSmsReminderOptIn(event.target.checked)}
                    disabled={startingSignature || previewComplete}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[#173f32]"
                  />
                  <span>
                    I confirm this is my mobile number and agree to receive SqueegeeKing texts about scheduled service visits{status.reminderPhoneLast4 ? ` at the number ending ${status.reminderPhoneLast4}` : " at the number I enter below"}. Message frequency varies; message and data rates may apply. Reply STOP to opt out or HELP for help. This is optional and not required to join.
                  </span>
                </label>
                {!status.reminderPhoneLast4 && smsReminderOptIn ? (
                  <label className="mt-3 block text-white/70">
                    Mobile number for visit reminders
                    <input
                      type="tel"
                      autoComplete="tel"
                      inputMode="tel"
                      value={reminderPhone}
                      onChange={(event) => setReminderPhone(event.target.value)}
                      disabled={startingSignature || previewComplete}
                      placeholder="(555) 555-5555"
                      className="mt-2 min-h-11 w-full rounded-xl border border-white/20 bg-[#0b1812] px-3 text-sm text-white placeholder:text-white/30 focus-visible:outline-2 focus-visible:outline-[#b8cdbf]"
                    />
                  </label>
                ) : null}
                <p className="mt-3 text-[11px] text-white/42">
                  See our <a href="/terms" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">text terms</a> and <a href="/privacy" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">privacy policy</a>.
                </p>
              </div>
            </section>
          ) : null}

          {nativeSigning && status.agreementComplete && !previewMode ? (
            <a
              href={`/api/enrollment/${encodeURIComponent(token)}/agreement`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-7 inline-flex min-h-11 items-center text-sm font-semibold text-[#d9d0bf] underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8cdbf]"
            >
              View your signed agreement (PDF) ↗
            </a>
          ) : null}

          {paymentResult === "cancelled" && !status.paymentComplete ? (
            <p className="mb-4 rounded-xl border border-[#b8cdbf]/20 bg-[#b8cdbf]/[0.06] px-4 py-3 text-xs leading-relaxed text-[#dce9e1]">
              No worries — Stripe setup was closed and nothing was charged. You can pick up right here.
            </p>
          ) : null}
          {status.needsHelp ? (
            <p className="mb-4 rounded-xl border border-amber-300/20 bg-amber-300/[0.07] px-4 py-3 text-xs leading-relaxed text-amber-100">
              We&apos;re giving this handoff a quick human check. Your agreement is safe; SqueegeeKing will follow up if anything is needed.
            </p>
          ) : null}
          {signatureError ? (
            <p
              aria-live="polite"
              className="mb-4 rounded-xl border border-rose-300/20 bg-rose-300/[0.07] px-4 py-3 text-xs leading-relaxed text-rose-100"
            >
              {signatureError}
            </p>
          ) : null}

          {cardStep ? null : previewComplete ? (
            <div className="flex min-h-14 w-full items-center justify-center rounded-2xl border border-emerald-300/25 bg-emerald-300/[0.07] px-5 text-center text-sm font-bold text-emerald-100">
              Test complete · this is exactly where the customer finishes
            </div>
          ) : nativeSigning && status.signingAvailable ? (
            <button
              type="button"
              onClick={submitNativeSignature}
              disabled={startingSignature || !signatureDataUrl || !consentAccepted || (renewalPreview && !renewalAccepted)}
              className="flex min-h-14 w-full items-center justify-center rounded-2xl border border-white/15 bg-[#f4efe6] px-5 text-sm font-bold text-[#173f32] shadow-[0_14px_34px_rgba(0,0,0,0.18)] transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-35"
            >
              {startingSignature ? "Safely recording…" : manualPayment ? "Sign and accept" : "Sign and continue to card setup"}
            </button>
          ) : status.signingAvailable ? (
            <button
              type="button"
              onClick={startSignature}
              disabled={startingSignature}
              className="flex min-h-14 w-full items-center justify-center rounded-2xl border border-white/15 bg-[#f4efe6] px-5 text-sm font-bold text-[#173f32] transition hover:bg-white disabled:cursor-wait disabled:opacity-70"
            >
              {startingSignature
                ? "Opening your secure agreement…"
                : "Review & sign my agreement"}
            </button>
          ) : status.portalUrl ? (
            <a
              href={status.portalUrl}
              className="flex min-h-14 w-full items-center justify-center rounded-2xl border border-white/15 bg-[#f4efe6] px-5 text-sm font-bold text-[#173f32] transition hover:bg-white"
            >
              Open my home
            </a>
          ) : paymentResult === "success" && !status.paymentComplete ? (
            <div className="rounded-2xl border border-white/[0.09] bg-white/[0.04] px-5 py-4 text-center text-sm text-white/60">
              Stripe is confirming your card and opening your home…
            </div>
          ) : null}

          <p className="mt-5 text-center text-[11px] leading-relaxed text-white/28">
            {previewMode
              ? "A real customer link is unique, private, and no-index. This demonstration records nothing and has no legal or billing effect."
              : manualPayment
              ? "No card is stored and automatic card billing is disabled. Questions? Reply to the SqueegeeKing email that brought you here."
              : "No payment is collected during card setup. Questions? Reply to the SqueegeeKing email that brought you here."}
          </p>
        </section>
      </div>
    </Container>
  );
}
