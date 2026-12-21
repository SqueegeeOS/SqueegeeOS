/** Draft only. Dates preserve the day of month, clamping to the last day as needed. */
export function monthlyInstallments(totalCents: number, firstChargeDate: unknown) {
  return calculateInstallments(totalCents, firstChargeDate);
}

export function previewMonthlyInstallments(totalCents: number, firstChargeDate: unknown) {
  return calculateInstallments(totalCents, firstChargeDate, true);
}

function calculateInstallments(totalCents: number, firstChargeDate: unknown, allowUnscheduled = false) {
  if (!Number.isSafeInteger(totalCents) || totalCents < 12) {
    throw new Error("Enter an annual plan total of at least 12 cents.");
  }
  const regularCents = Math.floor(totalCents / 12);
  const amount = (offset: number) => offset === 11 ? totalCents - 11 * regularCents : regularCents;
  if (allowUnscheduled && firstChargeDate === "") {
    return Array.from({ length: 12 }, (_, offset) => ({ date: null, amountCents: amount(offset) }));
  }
  const matches = typeof firstChargeDate === "string"
    ? /^(20\d{2})-(\d{2})-(\d{2})$/.exec(firstChargeDate)
    : null;
  if (!matches) throw new Error("Choose the first monthly payment date.");
  const [, y, m, d] = matches;
  const year = Number(y), month = Number(m), day = Number(d);
  const daysInMonth = (offset: number) =>
    new Date(Date.UTC(year, month + offset, 0)).getUTCDate();
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(0)) {
    throw new Error("Choose a valid first monthly payment date.");
  }
  return Array.from({ length: 12 }, (_, offset) => ({
    date: new Date(Date.UTC(year, month - 1 + offset, Math.min(day, daysInMonth(offset))))
      .toISOString().slice(0, 10),
    amountCents: amount(offset),
  }));
}

export const monthlyDraftBillingSummary =
  "The first term is paid in 12 monthly installments on the listed dates. The visit amounts show how the plan is priced; they are not additional charges. There is no automatic renewal in this draft.";

export const monthlyDraftBillingConsent =
  "Proposed authorization (not active): I authorize SqueegeeKing to charge my saved card on the 12 dates and for the 12 amounts listed. Approval and secure card setup would be required. This preview does not authorize payment.";
