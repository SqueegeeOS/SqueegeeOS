export interface RecurringMembershipValueRow {
  status: string;
  annual_value_cents: number | null;
}

export interface MembershipYearlyValueInput {
  annual_rate: number | null;
  visit_price: number | null;
  visits_per_year: number | null;
  recurring_services?: RecurringMembershipValueRow[] | null;
}

function positiveCents(value: number | null): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : null;
}

function annualCents(value: number | null): number | null {
  return typeof value === "number" && Number.isFinite(value)
    ? positiveCents(Math.round(value * 100))
    : null;
}

// The old combined annual amount may include only the original additions, not
// subsequent ones. Compare with every priced line, even if now paused/ended.
// Require an exact, unambiguous match; do not silently discard an unmatched
// stored annual override. Bound the lookup for unusually large imported plans.
function hasUniqueIncludedLines(residual: number, lines: number[]): boolean {
  if (residual <= 0) return false;
  const candidates = lines.filter((cents) => cents <= residual);
  if (candidates.length > 12) return false;
  const counts = new Map<number, number>([[0, 1]]);
  for (const line of candidates) {
    for (const [subtotal, count] of [...counts]) {
      const next = subtotal + line;
      if (next <= residual) {
        counts.set(next, Math.min(2, (counts.get(next) ?? 0) + count));
      }
    }
  }
  return counts.get(residual) === 1;
}

/** Planning value only: base plan plus active recurring services, counted once.
 * Never use this value as billing authorization or a charge amount.
 */
export function computeMembershipYearlyValue(
  member: MembershipYearlyValueInput,
): number | null {
  const stored = annualCents(member.annual_rate);
  const cadenceBase =
    typeof member.visit_price === "number" && member.visit_price > 0 &&
    typeof member.visits_per_year === "number" && member.visits_per_year > 0
      ? annualCents(member.visit_price * member.visits_per_year)
      : null;
  const rows = (member.recurring_services ?? []).flatMap((service) => {
    const cents = positiveCents(service.annual_value_cents);
    return cents === null ? [] : [{ status: service.status, cents }];
  });
  let base = stored ?? cadenceBase;
  if (base === null) return null;
  if (
    stored !== null && cadenceBase !== null &&
    hasUniqueIncludedLines(stored - cadenceBase, rows.map((row) => row.cents))
  ) {
    base = cadenceBase;
  }
  const activeCents = rows.reduce(
    (sum, row) => row.status === "active" ? sum + row.cents : sum,
    0,
  );
  return (base + activeCents) / 100;
}
