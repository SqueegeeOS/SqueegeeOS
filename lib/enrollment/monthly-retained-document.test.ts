import {createHash} from "node:crypto";
import {PDFDocument} from "pdf-lib";
import {expect,it,vi} from "vitest";
import {enrollmentTokenSha256} from "./token";
import {getPrivateMonthlyReceipt,recordConfirmedMonthlyReceipt} from "./monthly-retained-document";
import type {MonthlyRenewalStore} from "./monthly-enrollment-lifecycle";
it("serves only the exact retained PDF and rejects expired/mismatched private credentials",async()=>{
  const doc=await PDFDocument.create();doc.addPage();
  const bytes=Buffer.from(await doc.save());const sha256=createHash("sha256").update(bytes).digest("hex");
  const row={agreement_id:"agreement",packet_id:"packet",signed_revision:"a".repeat(64),pdf_sha256:sha256,signed_pdf_base64:bytes.toString("base64")};
  const load=vi.fn(async()=>row);const token="T".repeat(43);
  const args={agreementId:"agreement",packetId:"packet",revision:row.signed_revision,repository:{load},token,tokenSha256:enrollmentTokenSha256(token),tokenExpiresAt:"2027-01-01T00:00:00Z",now:new Date("2026-12-23T18:00:00Z")};
  await expect(getPrivateMonthlyReceipt({...args,token:"U".repeat(43)})).rejects.toThrow();
  expect(load).not.toHaveBeenCalled();
  const res=await getPrivateMonthlyReceipt(args);
  expect(res.headers.get("content-type")).toBe("application/pdf");
  expect(Buffer.from(await res.arrayBuffer()).equals(bytes)).toBe(true);
  await expect(getPrivateMonthlyReceipt({...args,packetId:"other"})).rejects.toThrow();
  load.mockResolvedValueOnce({...row,pdf_sha256:"b".repeat(64)});
  await expect(getPrivateMonthlyReceipt(args)).rejects.toThrow("digest mismatch");
  // Even a provider delivery event cannot claim delivery of a different PDF.
  const withLockedRecord=vi.fn(async()=>{throw new Error("store boundary reached")});
  await expect(recordConfirmedMonthlyReceipt({...args,store:{withLockedRecord} as MonthlyRenewalStore,deliveredDocumentSha256:"b".repeat(64),deliveredAt:args.now.toISOString()})).rejects.toThrow("differs");
  expect(withLockedRecord).not.toHaveBeenCalled();
  await expect(recordConfirmedMonthlyReceipt({...args,store:{withLockedRecord} as MonthlyRenewalStore,deliveredDocumentSha256:sha256,deliveredAt:args.now.toISOString()})).rejects.toThrow("store boundary reached");
  expect(withLockedRecord).toHaveBeenCalledOnce();
});
