import { notFound } from "next/navigation";
import { BillingForm } from "@/components/billing-form";
import { SettingsHead } from "@/components/page-header";
import { AiUse } from "@/components/usage-notice";
import { canManageBilling, getClient, getMemberRoles, parseId, row, rows } from "@/lib/data/load";
import { isAiAddon } from "@/lib/connectors/stripe/spec";
import { isBillingStatus } from "@/lib/hq/flags";
import { dollarsText } from "@/lib/money";
import { getEntitlements } from "@/lib/plans/entitlements";
import { offerSetup, planFeeCents } from "@/lib/plans/setup";
import { loadOfferState, UNREADABLE_OFFER } from "@/lib/proposals/load";
import { DEFAULT_OFFER, usdExact } from "@/lib/proposals/offer";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Billing settings" };

// Owners and admins only. Anyone else gets a 404, as for a page that does not exist; the database refuses staff the row as well. Above the
// fee: what the client's plan, add-ons and AI add-on come to now, so a fee set by hand that differs from it shows (plans spec §10, FR69: a
// price edit never changes a fee). Below it: this month's AI use against the caps (the figures staff never read, §7.3).
export default async function BillingSettingsPage({ params }: PageProps<"/clients/[clientId]/settings/billing">) {
  const client = await getClient(parseId((await params).clientId));
  if (!canManageBilling(await getMemberRoles(), client.agency_id)) notFound();
  const supabase = await createServerSupabase();
  const [billing, { offer, unreadable }, plan, locations, entitlements, agency] = await Promise.all([
    supabase.from("client_billing").select("*").eq("client_id", client.id).maybeSingle(),
    loadOfferState(supabase, client.agency_id),
    supabase.from("client_plans").select("plan_key, addons, ai_tier, internal").eq("client_id", client.id).maybeSingle(),
    supabase.from("locations").select("id", { count: "exact", head: true }).eq("client_id", client.id),
    getEntitlements(client.id),
    supabase.from("agencies").select("alert_client_id").eq("id", client.agency_id).maybeSingle(),
  ]);
  // the agency's own client for alerts (Task 21) holds the client's onboarding deal (Task 29): its deals, newest first, and always the one
  // linked now, so a save never drops it
  const alertClient = row(agency, "load the agency")?.alert_client_id ?? null;
  const linked = row(billing, "load the billing record")?.onboarding_opportunity_id ?? null;
  // ponytail: the newest 500 deals; a search when an agency's own client holds more
  const deals = alertClient ? rows(await supabase.from("opportunities").select("id, name").eq("client_id", alertClient).order("id", { ascending: false }).limit(500), "load the deals") : null;
  if (deals && linked && !deals.some((d) => d.id === linked)) deals.push({ id: linked, name: "The deal linked now" });
  // Task 25: the person who pays is a contact of the same client (the failed-payment email goes to them); the newest 500, and always the
  // one linked now
  const payer = row(billing, "load the billing record")?.billing_contact_id ?? null;
  const people = alertClient
    ? rows(await supabase.from("contacts").select("id, first_name, last_name, email").eq("client_id", alertClient).order("id", { ascending: false }).limit(500), "load the contacts")
    : null;
  const contacts = people?.map((c) => ({ id: c.id, name: [[c.first_name, c.last_name].filter(Boolean).join(" "), c.email].filter(Boolean).join(", ") || `Contact ${c.id}` })) ?? null;
  if (contacts && payer && !contacts.some((c) => c.id === payer)) contacts.push({ id: payer, name: "The contact linked now" });
  const record = row(billing, "load the billing record");
  const planned = row(plan, "load the plan");
  row(locations, "count the locations"); // throws on an error; the count itself comes with the response
  // An own account is never billed (PL10): no plan price to compare with its fee.
  const planFee = planned ? planFeeCents(offerSetup(offer ?? DEFAULT_OFFER), planned, Math.max(1, locations.count ?? 0)) : null;
  // No record yet: the defaults the database would give.
  const values = {
    billing_status: record && isBillingStatus(record.billing_status) ? record.billing_status : "active",
    monthly_fee: dollarsText(record?.monthly_fee_cents ?? 0),
    setup_fee: dollarsText(record?.setup_fee_cents ?? 0),
    term_months: record?.term_months?.toString() ?? "",
    started_on: record?.started_on ?? "",
    went_live_on: record?.went_live_on ?? "",
    term_ends_on: record?.term_ends_on ?? "",
    notes: record?.notes ?? "",
    onboarding_opportunity_id: record?.onboarding_opportunity_id?.toString() ?? "",
    stripe_customer_id: record?.stripe_customer_id ?? "",
    billing_contact_id: record?.billing_contact_id?.toString() ?? "",
  };
  return (
    <div className="flex flex-col gap-6">
      <SettingsHead slug="billing" />
      {unreadable && <p className="card max-w-xl p-4 text-sm font-medium">{UNREADABLE_OFFER}</p>}
      {!planned?.internal && (
        <div className="flex max-w-xl flex-col gap-1">
          <p>{planFee === null ? "No plan price yet" : `Plan price now: ${usdExact(planFee)}`}</p>
          <p className="meta">What the plan, add-ons and AI add-on come to for the client&apos;s locations. A new price on Plans and prices never changes the monthly fee below.</p>
        </div>
      )}
      <BillingForm clientId={client.id} values={values} deals={deals} contacts={contacts} aiAddon={isAiAddon(record?.ai_addon) ? record.ai_addon : null}
        stripeLinked={Boolean(record?.stripe_customer_id)}
      />
      <section aria-labelledby="ai-use" className="flex flex-col gap-3">
        <h2 id="ai-use" className="section-title">AI use this month</h2>
        <AiUse usage={entitlements.usage} />
      </section>
    </div>
  );
}
