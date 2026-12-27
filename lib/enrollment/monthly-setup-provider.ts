import type Stripe from "stripe";
import type { MonthlySetupAuthorization, MonthlySetupEvidence } from "./fixed-installment-setup-binding";
import { verifyFixedInstallmentSetup } from "./fixed-installment-setup-binding";

type Provider = Pick<Stripe, "accounts" | "checkout" | "setupIntents" | "paymentMethods">;
const id = (value: string | { id: string } | null | undefined) => typeof value === "string" ? value : value?.id ?? null;

/** The event must have been authenticated by the webhook verifier or retrieved by id
 * from Stripe. This function independently fetches the account and current objects;
 * it never trusts a browser return, updates a card default, or initiates billing. */
export async function readVerifiedMonthlySetupEvidence(input: {
  stripe: Provider; event: Stripe.Event; expected: MonthlySetupAuthorization;
}): Promise<MonthlySetupEvidence> {
  const { stripe, event, expected } = input;
  if (event.type !== "setup_intent.succeeded" || event.livemode !== expected.livemode ||
      (event.account && event.account !== expected.account) ||
      !Number.isFinite(Date.parse(expected.signedAt)) || event.created * 1000 < Date.parse(expected.signedAt) - 999) {
    throw new Error("Stripe event does not match this signed monthly enrollment.");
  }
  const account = await stripe.accounts.retrieveCurrent();
  if (account.id !== expected.account) throw new Error("Stripe account does not match monthly enrollment.");
  const session = await stripe.checkout.sessions.retrieve(expected.sessionId);
  const intentId = id(session.setup_intent);
  const eventIntentId = event.data.object.id;
  if (!intentId || intentId !== eventIntentId || session.id !== expected.sessionId ||
      session.livemode !== expected.livemode || session.mode !== "setup" ||
      session.status !== "complete" || session.payment_status !== "no_payment_required" ||
      session.payment_intent !== null || session.subscription !== null || session.amount_total !== null ||
      session.client_reference_id !== expected.packetId ||
      session.metadata?.homeatlas_operation !== "fixed_installment_enrollment_setup" ||
      session.metadata?.packet_id !== expected.packetId || session.metadata?.agreement_id !== expected.agreementId ||
      session.metadata?.signed_revision !== expected.signedRevision) {
    throw new Error("Stripe Checkout is not the completed card-only session for this signed agreement.");
  }
  const intent = await stripe.setupIntents.retrieve(intentId);
  const methodId = id(intent.payment_method);
  if (!methodId || intent.id !== intentId || intent.livemode !== expected.livemode) {
    throw new Error("Stripe SetupIntent is not a matching saved-card intent.");
  }
  const method = await stripe.paymentMethods.retrieve(methodId);
  if (method.livemode !== expected.livemode) throw new Error("Stripe payment method mode does not match enrollment.");
  const evidence: MonthlySetupEvidence = {
    account: account.id, livemode: session.livemode, sessionId: session.id,
    sessionMode: session.mode, sessionStatus: session.status!, sessionSetupIntentId: intentId,
    sessionCustomerId: id(session.customer), intentId: intent.id, intentStatus: intent.status,
    intentUsage: intent.usage, intentCustomerId: id(intent.customer), intentPaymentMethodId: methodId,
    paymentMethodId: method.id, paymentMethodCustomerId: id(method.customer), paymentMethodType: method.type,
    metadata: intent.metadata ?? {},
  };
  verifyFixedInstallmentSetup(expected, evidence);
  return evidence;
}
