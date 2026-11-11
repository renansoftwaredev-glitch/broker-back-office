import { notFound } from "next/navigation";
import { CouponsCard, LateFeeCard, SavedItemsCard, TaxRatesCard } from "@/components/invoice-money-settings";
import { InvoiceSettingsForm } from "@/components/invoice-settings-form";
import { SettingsHead } from "@/components/page-header";
import { PaymentSettingsForm } from "@/components/payment-settings-form";
import { getClient, getClientPowers, parseId, row, rows } from "@/lib/data/load";
import { isPaymentProvider, PROVIDER_NAMES } from "@/lib/payments/capabilities";
import { DEFAULT_DEPOSIT_BP } from "@/lib/payments/deposit-caps";
import type { LateFeePolicy, TaxRate } from "@/lib/payments/invoice-math";
import { paymentProvidersFor } from "@/lib/payments/provider";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Payment settings" };

// The client's default payment provider (engine Task 24): owners and admins only (EN16); anyone else gets a 404, and the database refuses
// staff the change as well. The choices are paymentProvidersFor's: Manual (cash, check) and the providers the client connected; a funding
// or credit-repair client is never offered Stripe (EN3, PY001). Task 34a: the invoice defaults below it (InvoiceSettingsForm). Task 34b: tax
// rates, late fees, coupons and saved items (invoice-money-settings); no surcharge setting (GHL-PARITY M23).
export default async function PaymentSettingsPage({ params }: PageProps<"/clients/[clientId]/settings/payments">) {
  const clientId = parseId((await params).clientId);
  const [client, powers] = await Promise.all([getClient(clientId), getClientPowers(clientId)]);
  if (!powers.admin) notFound();
  const supabase = await createServerSupabase();
  const [settings, live, location, coupons, uses, items] = await Promise.all([
    supabase
      .from("payment_settings")
      .select("default_provider, invoice_prefix, invoice_due_days, invoice_title, invoice_terms, business_name, business_address, business_phone, logo_url, tax_rates, late_fee, estimate_prefix, estimate_expiry_days, deposit_percent_bp, deposit_state")
      .eq("client_id", clientId)
      .maybeSingle(),
    supabase.from("connections").select("provider").eq("client_id", clientId).eq("status", "connected"),
    supabase.from("locations").select("address, phone").eq("client_id", clientId).order("id").limit(1).maybeSingle(),
    supabase
      .from("coupons")
      .select("id, code, kind, value, active, max_redemptions, limit_per_contact, starts_on, ends_on, duration, duration_months")
      .eq("client_id", clientId)
      .order("active", { ascending: false })
      .order("code"),
    supabase.rpc("coupon_uses", { p_client_id: clientId }), // Task 92-5 (C92): counted in the database, as the limit counts them
    supabase.from("invoice_items").select("id, name, unit_cents, taxable").eq("client_id", clientId).order("name"),
  ]);
  const stored = row(settings, "load the payment settings");
  const saved = stored?.default_provider ?? "manual";
  const first = row(location, "load the location");
  const used = new Map(rows(uses, "load the coupon uses").map((u) => [u.coupon_id, u.used]));
  const options = paymentProvidersFor(client.pack_key, rows(live, "load the connections").map((c) => c.provider));
  return (
    <div className="flex flex-col gap-6">
      <SettingsHead slug="payments" title="Payment settings" />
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
          estimate_prefix: stored?.estimate_prefix ?? "EST-",
          estimate_expiry_days: stored?.estimate_expiry_days ?? 30,
          deposit_percent: (stored?.deposit_percent_bp ?? DEFAULT_DEPOSIT_BP) / 100,
          deposit_state: stored?.deposit_state ?? null,
        }}
        fallback={{ name: client.name, address: first?.address ?? null, phone: first?.phone ?? null }}
      />
      <div className="flex max-w-xl flex-col gap-6">
        <TaxRatesCard clientId={clientId} rates={(stored?.tax_rates ?? []) as TaxRate[]} />
        <LateFeeCard clientId={clientId} policy={(stored?.late_fee ?? null) as LateFeePolicy | null} />
        <CouponsCard
          clientId={clientId}
          coupons={rows(coupons, "load the coupons").map(({ kind, duration, ...c }) => ({
            ...c,
            kind: kind as "percent" | "fixed",
            duration: duration as "once" | "forever" | "months",
            used: used.get(c.id) ?? 0,
          }))}
        />
        <SavedItemsCard clientId={clientId} items={rows(items, "load the saved items")} />
      </div>
    </div>
  );
}
