import { notFound } from "next/navigation";
import { PaymentSettingsForm } from "@/components/payment-settings-form";
import { getClient, getClientPowers, parseId, row, rows } from "@/lib/data/load";
import { isPaymentProvider, PROVIDER_NAMES } from "@/lib/payments/capabilities";
import { paymentProvidersFor } from "@/lib/payments/provider";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Payment settings" };

// The client's default payment provider (engine Task 24): owners and admins only (EN16); anyone else gets a 404, and the database refuses
// staff the change as well. The choices are paymentProvidersFor's: Manual (cash, check) and the providers the client connected; a funding
// or credit-repair client is never offered Stripe (EN3, PY001).
export default async function PaymentSettingsPage({ params }: PageProps<"/clients/[clientId]/settings/payments">) {
  const clientId = parseId((await params).clientId);
  const [client, powers] = await Promise.all([getClient(clientId), getClientPowers(clientId)]);
  if (!powers.admin) notFound();
  const supabase = await createServerSupabase();
  const [settings, live] = await Promise.all([
    supabase.from("payment_settings").select("default_provider").eq("client_id", clientId).maybeSingle(),
    supabase.from("connections").select("provider").eq("client_id", clientId).eq("status", "connected"),
  ]);
  const saved = row(settings, "load the payment settings")?.default_provider ?? "manual";
  const options = paymentProvidersFor(client.pack_key, rows(live, "load the connections").map((c) => c.provider));
  return (
    <PaymentSettingsForm
      clientId={clientId}
      current={isPaymentProvider(saved) && options.includes(saved) ? saved : "manual"}
      unavailable={isPaymentProvider(saved) && !options.includes(saved) ? PROVIDER_NAMES[saved] : null}
      options={options.map((key) => ({ key, name: PROVIDER_NAMES[key] }))}
    />
  );
}
