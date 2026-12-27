import { createHash } from "node:crypto";
import { expect,it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { freezeFixedInstallments } from "./fixed-installment-contract";
import { monthlySnapshotRevision } from "./monthly-enrollment-lifecycle";
import { prepareMonthlyNativeSignature } from "./monthly-native-signature";
import { enrollmentTokenSha256 } from "./token";
import type { EnrollmentDocumentSnapshot, EnrollmentPacketRow } from "./types";

const now=new Date("2026-12-23T16:00:00Z");
const token="T".repeat(43);
const source:EnrollmentDocumentSnapshot={
  schemaVersion:2,presentationId:"synthetic",customer:{name:"Synthetic Fixture",email:"fixture@example.com",phone:null},
  property:{fullAddress:"123 Test Street, Chico, CA 95928",squareFeet:2500,twoStory:false},
  plan:{tier:"quarterly",tierLabel:"Quarterly",cadence:"Every 3 months",visitsPerYear:4,
    firstVisitPriceCents:63000,recurringVisitPriceCents:56500,annualizedValueCents:226000,addonDiscountPercent:0,
    summary:"Synthetic scope only",customerChoiceNote:"Test terms",visits:[63000,56500,50000,56500].map((priceCents,i)=>({label:"Visit "+(i+1),timing:"Quarterly",
      priceCents,exteriorWindows:"included",interiorWindows:i===0?"included":"not_included",screens:"included",cobwebRemoval:"not_included",notes:"Synthetic terms"}))},
  payment:{rail:"stripe_card",arrangementSummary:"fixture"},disclosures:{salesContext:"remote",homeSolicitationNoticeDays:null,
    renewalSummary:"",cancellationSummary:"Test only",rateChangeSummary:"",billingSummary:"",billingConsent:""},createdAt:now.toISOString()
};
const snapshot=freezeFixedInstallments(source,"2027-01-01",now,232780,true);
snapshot.disclosures.cancellationSummary="Synthetic cancellation fixture: not a customer-facing agreement.";
const packet={id:"synthetic-packet",status:"signature_sent",signature_provider:"homeatlas_native",sales_context:"remote",
  payment_rail:"stripe_card",public_token_expires_at:"2027-01-10T00:00:00Z",public_token_sha256:enrollmentTokenSha256(token),document_snapshot:snapshot} as EnrollmentPacketRow;
const fixture={packet,token,presentedRevision:monthlySnapshotRevision(snapshot),signatureDataUrl:"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKbkAAAAASUVORK5CYII=",
  acceptedAgreement:true,acceptedAnnualRenewal:true,customerId:"cus_Fixture",accountId:"acct_Fixture",livemode:false,now};

it("prepares an actual signed PDF and immutable monthly evidence without billing",async()=>{
  const result=await prepareMonthlyNativeSignature(fixture);
  expect(result.record.signedRevision).toBe(fixture.presentedRevision);
  expect(result.record.renewalConsentAt).toBe(now.toISOString());
  expect(result.record.savedPaymentMethodId).toBeNull();
  const pdf=Buffer.from(result.evidence.signedPdfBase64,"base64");
  expect(createHash("sha256").update(pdf).digest("hex")).toBe(result.evidence.pdfSha256);
  expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThan(0);
});
it("rejects stale terms, missing affirmative renewal consent, wrong token, or preview disclaimer",async()=>{
  for(const attempt of [
    {...fixture,presentedRevision:"wrong"},
    {...fixture,acceptedAnnualRenewal:false},
    {...fixture,token:"U".repeat(43)},
    {...fixture,packet:{...packet,document_snapshot:{...snapshot,disclosures:{...snapshot.disclosures,cancellationSummary:"Owner preview only"}}}},
    {...fixture,now:new Date("2027-01-02T00:00:00Z")},
  ]) await expect(prepareMonthlyNativeSignature(attempt)).rejects.toThrow();
});

it("supports undated manual monthly sign and card-save while forbidding automatic billing",async()=>{
  const {freezeManualMonthlyCardSave}=await import("./fixed-installment-contract");
  const {checkTerms,monthlyCardSetupForSignedRecord}=await import("./monthly-enrollment-lifecycle");
  const manual=freezeManualMonthlyCardSave(source,232780);
  const later=new Date("2027-02-15T16:00:00Z");
  const prepared=await prepareMonthlyNativeSignature({...fixture,now:later,packet:{
    ...packet,public_token_expires_at:"2027-03-01T00:00:00Z",document_snapshot:manual,
  },presentedRevision:monthlySnapshotRevision(manual)});
  expect(prepared.record.snapshot.payment?.fixedInstallments?.payments).toEqual([
    ...Array.from({length:11},()=>({date:"",amountCents:19398})),{date:"",amountCents:19402},
  ]);
  const request=monthlyCardSetupForSignedRecord(prepared.record,token,"https://www.squeegeeking.net",later);
  expect(request.mode).toBe("setup");
  expect(request).not.toHaveProperty("line_items");
  expect(request).not.toHaveProperty("subscription_data");
  expect(request).not.toHaveProperty("payment_intent_data");
  expect(()=>checkTerms(prepared.record,later)).toThrow(/cannot authorize automatic billing/);
  expect(prepared.record.authorizedTermStarts).toEqual([]);
});
