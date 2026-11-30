const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const MAX_TECHNICIAN_TIP_CENTS = 1_000_000;

export interface TechnicianJobTip {
  amountCents: number;
  reportedAt: string;
}

export function isTipAssignmentId(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function validateTechnicianTipInput(value: unknown): { assignmentId: string; amountCents: number } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (
    Object.keys(input).some((key) => key !== "assignmentId" && key !== "amountCents") ||
    !isTipAssignmentId(input.assignmentId) ||
    typeof input.amountCents !== "number" ||
    !Number.isSafeInteger(input.amountCents) ||
    input.amountCents < 0 ||
    input.amountCents > MAX_TECHNICIAN_TIP_CENTS
  ) return null;
  return { assignmentId: input.assignmentId, amountCents: input.amountCents };
}

/** An empty field is not submitted. Explicit zero records no tip. */
export function dollarsToTechnicianTipCents(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d{1,5}(?:\.\d{1,2})?$/.test(trimmed)) return null;
  const [dollars, cents = ""] = trimmed.split(".");
  const total = Number(dollars) * 100 + Number(cents.padEnd(2, "0"));
  return total <= MAX_TECHNICIAN_TIP_CENTS ? total : null;
}
