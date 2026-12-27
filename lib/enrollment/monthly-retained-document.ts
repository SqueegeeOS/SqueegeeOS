import "server-only";
import {createHash} from "node:crypto";
import type {SupabaseClient} from "@supabase/supabase-js";
import {enrollmentTokenMatches} from "./token";
import {persistMonthlyReceipt} from "./monthly-enrollment-verified-transitions";
import type {MonthlyRenewalStore} from "./monthly-enrollment-lifecycle";

type StoredDocument={agreement_id:string;packet_id:string;signed_revision:string;pdf_sha256:string;signed_pdf_base64:string};
function exactDocument(row:StoredDocument,agreementId:string,packetId:string,revision:string) {
  if(row.agreement_id!==agreementId || row.packet_id!==packetId || row.signed_revision!==revision ||
      !/^[a-f0-9]{64}$/.test(row.pdf_sha256) || row.signed_pdf_base64.length>2800000 ||
      !/^[A-Za-z0-9+/=]+$/.test(row.signed_pdf_base64))throw new Error("Signed agreement document not verified.");
  const bytes=Buffer.from(row.signed_pdf_base64,"base64");
  if(bytes.subarray(0,5).toString("ascii")!=="%PDF-" ||
      createHash("sha256").update(bytes).digest("hex")!==row.pdf_sha256)throw new Error("Signed agreement document digest mismatch.");
  return {bytes,sha256:row.pdf_sha256};
}
export interface RetainedMonthlyDocumentRepository {
  load(agreementId:string):Promise<StoredDocument|null>;
}
export function buildSupabaseMonthlyDocumentRepository(supabase:SupabaseClient):RetainedMonthlyDocumentRepository {
  return {async load(agreementId){
    const result=await supabase.from("monthly_enrollment_signed_records")
      .select("agreement_id,packet_id,signed_revision,pdf_sha256,signed_pdf_base64").eq("agreement_id",agreementId).maybeSingle();
    if(result.error)throw new Error("Retained agreement could not be read.");
    return result.data as StoredDocument|null;
  }};
}
type Identity={agreementId:string;packetId:string;revision:string;repository:RetainedMonthlyDocumentRepository};
async function loadExact(input:Identity) {
  const row=await input.repository.load(input.agreementId);
  if(!row)throw new Error("Retained agreement not found.");
  return exactDocument(row,input.agreementId,input.packetId,input.revision);
}
/** Customer download during private enrollment. Server resolves packet identity and
 * token hash first. Do not reuse the purpose-limited cancellation capability. */
export async function getPrivateMonthlyReceipt(input:Identity & {token:string;tokenSha256:string;tokenExpiresAt:string;now:Date}){
  if(!enrollmentTokenMatches(input.token,input.tokenSha256)||!(Date.parse(input.tokenExpiresAt)>input.now.getTime()))throw new Error("Private agreement link expired or invalid.");
  const document=await loadExact(input);
  return new Response(new Uint8Array(document.bytes),{headers:{
    "Content-Type":"application/pdf","Content-Disposition":'attachment; filename="SqueegeeKing-signed-agreement.pdf"',
    "Cache-Control":"private,no-store,max-age=0","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff",
  }});
}
/** Only authenticated delivery events can call this server boundary. The expected
 * digest is retrieved from the durable signed evidence, not accepted from caller.
 * Download or queued email alone is not proof of delivery. */
export async function recordConfirmedMonthlyReceipt(input:Identity & {store:MonthlyRenewalStore;deliveredDocumentSha256:string;deliveredAt:string;now:Date}){
  const document=await loadExact(input);
  if(input.deliveredDocumentSha256!==document.sha256)throw new Error("Delivered receipt differs from the retained signed document.");
  return persistMonthlyReceipt({...input,expectedDocumentSha256:document.sha256});
}
