import { notFound } from "next/navigation";
import { InvoiceSettingsForm } from "@/components/invoice-settings-form";
import { PaymentSettingsForm } from "@/components/payment-settings-form";
import { getClient, getClientPowers, parseId, row, rows } from "@/lib/data/load";
import { isPaymentProvider, PROVIDER_NAMES } from "@/lib/payments/capabilities";
import { paymentProvidersFor } from "@/lib/payments/provider";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Payment settings" };

// The client's default payment provider (engine Task 24): owners and admins only (EN16); anyone else gets a 404, and the database refuses
// staff the change as well. The choices are paymentProvidersFor's: Manual (cash, check) and the providers the client connected; a funding
// or credit-repair client is never offered Stripe (EN3, PY001). Task 34a: the invoice defaults below it (InvoiceSettingsForm).
export default async function PaymentSettingsPage({ params }: PageProps<"/clients/[clientId]/settings/payments">) {
  const clientId = parseId((await params).clientId);
  const [client, powers] = await Promise.all([getClient(clientId), getClientPowers(clientId)]);
  if (!powers.admin) notFound();
  const supabase = await createServerSupabase();
  const [settings, live, location] = await Promise.all([
    supabase
      .from("payment_settings")
      .select("default_provider, invoice_prefix, invoice_due_days, invoice_title, invoice_terms, business_name, business_address, business_phone, logo_url")
      .eq("client_id", clientId)
      .maybeSingle(),
    supabase.from("connections").select("provider").eq("client_id", clientId).eq("status", "connected"),
    supabase.from("locations").select("address, phone").eq("client_id", clientId).order("id").limit(1).maybeSingle(),
  ]);
  const stored = row(settings, "load the payment settings");
  const saved = stored?.default_provider ?? "manual";
  const first = row(location, "load the location");
  const options = paymentProvidersFor(client.pack_key, rows(live, "load the connections").map((c) => c.provider));
  return (
    <div className="flex flex-col gap-6">
      <PaymentSettingsForm
        clientId={clientId}
        current={isPaymentProvider(saved) && options.includes(saved) ? saved : "manual"}
        unavailable={isPaymentProvider(saved) && !options.includes(saved) ? PROVIDER_NAMES[saved] : null}
        options={options.map((key) => ({ key, name: PROVIDER_NAMES[key] }))}
      />
      <InvoiceSettingsForm
        clientId={clientId}
        settings={{
          invoice_prefix: stored?.invoice_prefix ?? "INV-",
          invoice_due_days: stored?.invoice_due_days ?? 30,
          invoice_title: stored?.invoice_title ?? "Invoice",
          invoice_terms: stored?.invoice_terms ?? null,
          business_name: stored?.business_name ?? null,
          business_address: stored?.business_address ?? null,
          business_phone: stored?.business_phone ?? null,
          logo_url: stored?.logo_url ?? null,
        }}
        fallback={{ name: client.name, address: first?.address ?? null, phone: first?.phone ?? null }}
      />
    </div>
  );
}
