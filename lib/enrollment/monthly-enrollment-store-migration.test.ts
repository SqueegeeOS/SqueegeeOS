import { readFileSync } from "node:fs";
import { expect,it } from "vitest";

const migration=readFileSync(new URL("../persistence/supabase/migrations/20261223160000_monthly_enrollment_signed_records.sql",import.meta.url),"utf8");
const legacyCandidate=readFileSync(new URL("../billing/automatic-billing-candidates.ts",import.meta.url),"utf8");
const legacyExecutor=readFileSync(new URL("../billing/automatic-billing-executor.ts",import.meta.url),"utf8");

it("stores one immutable signed monthly record per packet with no public access",()=>{
  expect(migration).toContain("packet_id uuid not null unique");
  expect(migration).toContain("for update");
  expect(migration).toContain("force row level security");
  expect(migration).toContain("from public, anon, authenticated, service_role");
  expect(migration).toContain("grant update (state, revision)");
  expect(migration).toContain("public_token_sha256 is distinct from p_presented_token_sha256");
  expect(migration).toContain("document_snapshot is distinct from p_record->'snapshot'");
  expect(migration).toContain("agreement versions must be approved");
  expect(migration).toContain("owner preview only");
  expect(migration).not.toMatch(/insert into public\.(?:signed_agreements|memberships)\b/);
});
it("legacy automatic service-month candidates and execution both explicitly exclude other schedules",()=>{
  expect(legacyCandidate).toContain('billing_schedule !== "first_of_service_month"');
  expect(legacyExecutor).toContain('billing_schedule !== "first_of_service_month"');
});
