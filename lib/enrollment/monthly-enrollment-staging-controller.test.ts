import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {createHash,randomUUID} from "node:crypto";
import {PDFDocument} from "pdf-lib";
import {describe,expect,it,vi} from "vitest";
import type Stripe from "stripe";
import type {SupabaseClient} from "@supabase/supabase-js";
import {createMonthlyEnrollmentStagingController} from "./monthly-enrollment-staging-controller";
import {buildMonthlyCasStore,persistInitialMonthlySignature,type MonthlyRecordCasBackend} from "./monthly-enrollment-durable-store";
import {freezeManualMonthlyCardSave} from "./fixed-installment-contract";
import {checkTerms,monthlySnapshotRevision} from "./monthly-enrollment-lifecycle";
import {enrollmentTokenSha256} from "./token";
import type {EnrollmentDocumentSnapshot,EnrollmentPacketRow} from "./types";

type DB={exec:(sql:string)=>Promise<unknown>;query:<T=Record<string,unknown>>(sql:string,args?:unknown[])=>Promise<{rows:T[]}>;close:()=>Promise<void>};
const packagePath=process.env.MONTHLY_PGLITE_PATH;
const migration=readFileSync(new URL("../persistence/supabase/migrations/20261223160000_monthly_enrollment_signed_records.sql",import.meta.url),"utf8");
const token="T".repeat(43);
const sig="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKbkAAAAASUVORK5CYII=";

async function database() {
  const require=createRequire(import.meta.url);
  const {PGlite}=require(packagePath!) as {PGlite:new()=>DB};
  const db=new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create table public.agreement_document_versions(id uuid primary key,document_kind text,status text);
    create table public.enrollment_packets(
      id uuid primary key,public_token_sha256 text,public_token_expires_at timestamptz,status text,
      signature_provider text,sales_context text,payment_rail text,signed_at timestamptz,signed_agreement_id uuid,
      membership_id uuid,native_signature_started_at timestamptz,document_snapshot jsonb,
      signature_sent_at timestamptz,msa_version_id uuid,service_agreement_version_id uuid
    );
    grant select,update on public.enrollment_packets to service_role;
    grant select on public.agreement_document_versions to service_role;
    insert into public.agreement_document_versions values
    ('00000000-0000-4000-8000-000000000001','master_service_agreement','approved'),
    ('00000000-0000-4000-8000-000000000002','service_quote_agreement','approved');
  `);
  await db.exec(migration);
  return db;
}

describe.skipIf(!packagePath)("isolated end-to-end monthly signing/Checkout/read-back with actual Postgres engine",()=>{
  it("signs, retains, recovers a single card setup, verifies provider event, downloads exact PDF, rejects automatic billing",async()=>{
    const db=await database();
    try{
      const signedAt=new Date();
      let clock=signedAt;
      const raw:EnrollmentDocumentSnapshot={
        schemaVersion:2,presentationId:"fixture",customer:{name:"Synthetic Fixture",email:"fixture@example.com",phone:null},
        property:{fullAddress:"123 Synthetic Street, Chico, CA 95928",squareFeet:2500,twoStory:false},
        plan:{tier:"quarterly",tierLabel:"Quarterly",cadence:"Every 3 months",visitsPerYear:4,firstVisitPriceCents:63000,recurringVisitPriceCents:56500,
          annualizedValueCents:226000,addonDiscountPercent:0,summary:"Synthetic scope",customerChoiceNote:"Test only",
          visits:[63000,56500,50000,56500].map((priceCents,i)=>({label:"Visit "+(i+1),timing:"Quarterly",priceCents,exteriorWindows:"included",
            interiorWindows:i===0?"included":"not_included",screens:"included",cobwebRemoval:"not_included",notes:"Synthetic"}))},
        payment:{rail:"stripe_card",arrangementSummary:"Fixture"},disclosures:{salesContext:"remote",homeSolicitationNoticeDays:null,
          renewalSummary:"",cancellationSummary:"Test only",rateChangeSummary:"",billingSummary:"",billingConsent:""},createdAt:signedAt.toISOString(),
      };
      const snapshot=freezeManualMonthlyCardSave(raw,232780);
      snapshot.disclosures.cancellationSummary="Synthetic direct cancellation fixture. Not a live customer agreement.";
      const revision=monthlySnapshotRevision(snapshot), packetId=randomUUID();
      await db.query(`insert into public.enrollment_packets(id,public_token_sha256,public_token_expires_at,status,signature_provider,sales_context,payment_rail,document_snapshot,signature_sent_at,msa_version_id,service_agreement_version_id)
        values($1,$2,now()+interval '1 day','signature_sent','homeatlas_native','remote','stripe_card',$3,now()-interval '1 hour','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002')`,
        [packetId,enrollmentTokenSha256(token),JSON.stringify(snapshot)]);
      await db.exec("set role service_role");
      type Row=NonNullable<Awaited<ReturnType<MonthlyRecordCasBackend["read"]>>>;
      const backend:MonthlyRecordCasBackend={
        async read(id){return (await db.query<Row>("select agreement_id,packet_id,signed_revision,immutable_record,state,revision from public.monthly_enrollment_signed_records where agreement_id=$1",[id])).rows[0]??null;},
        async compareAndSet(id,expectedRevision,state) {
          const result=await db.query<{revision:number}>("update public.monthly_enrollment_signed_records set state=$1,revision=$2 where agreement_id=$3 and revision=$4 returning revision",[JSON.stringify(state),expectedRevision+1,id,expectedRevision]);
          return result.rows[0]?.revision===expectedRevision+1;
        }
      };
      const store=buildMonthlyCasStore(backend);
      const rpc=vi.fn(async(_name:string,args:Record<string,unknown>)=>{
        try{
          const result=await db.query<{agreement:string}>("select public.record_monthly_enrollment_signature($1,$2,$3,$4,$5,$6,$7,$8,$9) as agreement",
            [args.p_packet_id,args.p_agreement_id,args.p_expected_token_sha256,args.p_presented_token_sha256,
              JSON.stringify(args.p_record),JSON.stringify(args.p_state),args.p_signature_sha256,args.p_pdf_sha256,args.p_signed_pdf_base64]);
          return {data:result.rows[0]?.agreement,error:null};
        }catch(error){return {data:null,error};}
      });
      let session:Stripe.Checkout.Session|null=null;
      let createCount=0;
      let completed=false;
      const depsStripe={
        accounts:{retrieveCurrent:async()=>({id:"acct_Fixture"})},
        paymentMethodConfigurations:{retrieve:async()=>({id:"pmc_Fixture",active:true,livemode:false,card:{available:true},link:{available:true},cashapp:{available:true}})},
        checkout:{sessions:{
          async create(params:Stripe.Checkout.SessionCreateParams,opts:Stripe.RequestOptions){
            expect(opts.idempotencyKey).toMatch(/^homeatlas:monthly-setup:/);
            expect(params.mode).toBe("setup");expect(params).not.toHaveProperty("line_items");expect(params.wallet_options?.link?.display).toBe("never");expect(params).not.toHaveProperty("subscription_data");
            if(!session){
              createCount++;
              session={id:"cs_test_Fixture",mode:"setup",livemode:false,status:"open",customer:params.customer,
                client_reference_id:params.client_reference_id,metadata:params.metadata,payment_intent:null,subscription:null,amount_total:null,
                payment_status:"no_payment_required",payment_method_configuration_details:{id:"pmc_Fixture"},
                payment_method_types:["card","link"],wallet_options:{link:{display:"never"}},expires_at:Math.floor(signedAt.getTime()/1000)+3600,url:"https://checkout.stripe.com/c/pay/fixture"} as Stripe.Checkout.Session;
            }
            return session;
          },
          async retrieve(){
            if(!session)throw new Error("No session");
            return completed?{...session,status:"complete",setup_intent:"seti_Fixture"}:session;
          },
        }},
        setupIntents:{retrieve:async()=>({id:"seti_Fixture",livemode:false,status:"succeeded",usage:"off_session",customer:"cus_Fixture",payment_method:"pm_Fixture",metadata:session?.metadata})},
        paymentMethods:{retrieve:async()=>({id:"pm_Fixture",livemode:false,customer:"cus_Fixture",type:"card"})},
        events:{retrieve:async(id:string)=>({id,type:"setup_intent.succeeded",livemode:false,created:Math.floor(clock.getTime()/1000),data:{object:{id:"seti_Fixture",metadata:session?.metadata}}})},
      } as unknown as Stripe;
      const documents={async load(id:string){
        return (await db.query<{agreement_id:string;packet_id:string;signed_revision:string;pdf_sha256:string;signed_pdf_base64:string}>(
          "select agreement_id,packet_id,signed_revision,pdf_sha256,signed_pdf_base64 from public.monthly_enrollment_signed_records where agreement_id=$1",[id])).rows[0]??null;
      }};
      let delivered:{agreementId:string;packetId:string;revision:string;documentSha256:string;deliveredAt:string}|null=null;
      const controller=createMonthlyEnrollmentStagingController({mode:"isolated_test",testAccountId:"acct_Fixture",configurationId:"pmc_Fixture",now:()=>clock,
        store,stripe:depsStripe,documents,
        async findPacket(t){return (await db.query<EnrollmentPacketRow>("select * from public.enrollment_packets where public_token_sha256=$1",[enrollmentTokenSha256(t)])).rows[0]??null;},
        async findAgreementId(id){return (await db.query<{agreement_id:string}>("select agreement_id from public.monthly_enrollment_signed_records where packet_id=$1",[id])).rows[0]?.agreement_id??null;},
        async resolveTestCustomer(){return {id:"cus_Fixture",accountId:"acct_Fixture",livemode:false};},
        persistSignature:input=>persistInitialMonthlySignature({...input,supabase:{rpc} as unknown as SupabaseClient}),
        verifyTestReceiptDelivery:async id=>id==="delivery_fixture"?delivered:null,
      });
      const access={token,revision};
      await expect(controller.setup(access)).rejects.toThrow("Sign");
      await expect(controller.sign({...access,signatureDataUrl:sig,acceptedAgreement:true,acceptedAnnualRenewal:false})).rejects.toThrow();
      const signed=await controller.sign({...access,signatureDataUrl:sig,acceptedAgreement:true,acceptedAnnualRenewal:true});
      expect(signed.kind).toBe("redirect");
      const agreementId=signed.agreementId;
      const repeat=await controller.sign({...access,signatureDataUrl:sig,acceptedAgreement:true,acceptedAnnualRenewal:true});
      expect(repeat.agreementId).toBe(agreementId);expect(createCount).toBe(1);
      expect((await backend.read(agreementId))?.state.checkoutSessionId).toBe("cs_test_Fixture");
      await expect(controller.reconcileProviderEvent("evt_Fixture")).rejects.toThrow("completed card-only");
      completed=true;clock=new Date(signedAt.getTime()+10000);
      expect(await controller.reconcileProviderEvent("evt_Fixture")).toEqual({cardSaved:true});
      expect(await controller.reconcileProviderEvent("evt_Fixture")).toEqual({cardSaved:true});
      expect((await backend.read(agreementId))?.state.savedPaymentMethodId).toBe("pm_Fixture");
      expect((await controller.setup(access)).kind).toBe("card_saved");
      const res=await controller.downloadReceipt(access);
      const bytes=Buffer.from(await res.arrayBuffer());
      expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(0);
      expect((await backend.read(agreementId))?.state.receipt).toBeNull();
      const digest=createHash("sha256").update(bytes).digest("hex");
      delivered={agreementId,packetId,revision,documentSha256:digest,deliveredAt:clock.toISOString()};
      await expect(controller.confirmReceiptDelivery("unknown")).rejects.toThrow("No verified");
      expect(await controller.confirmReceiptDelivery("delivery_fixture")).toEqual({receiptRecorded:true});
      const read=()=>store.withLockedRecord(agreementId,record=>({record,result:record}));
      const record=await read();
      expect(record.receipt?.retainedDocumentSha256).toBe(digest);
      expect(record.authorizedTermStarts).toEqual([]);
      expect(record.snapshot.payment?.fixedInstallments?.payments.reduce((sum,p)=>sum+p.amountCents,0)).toBe(232780);
      expect(()=>checkTerms(record,clock)).toThrow("cannot authorize automatic billing");
      expect(record.snapshot.payment?.fixedInstallments?.payments.every(p=>p.date==="")).toBe(true);
      expect((await db.query<{count:string}>("select count(*)::text as count from public.monthly_enrollment_signed_records")).rows[0]?.count).toBe("1");
      const legacy=(await db.query<{signed_agreement_id:null;membership_id:null}>("select signed_agreement_id,membership_id from public.enrollment_packets")).rows[0];
      expect(legacy).toEqual({signed_agreement_id:null,membership_id:null});
      expect(rpc).toHaveBeenCalledOnce();
    }finally{await db.close();}
  },30000);
});
