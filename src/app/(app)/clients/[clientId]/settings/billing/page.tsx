import { notFound } from "next/navigation";
import { BillingForm } from "@/components/billing-form";
import { canManageBilling, getClient, getMemberRoles, parseId, row } from "@/lib/data/load";
import { isBillingStatus } from "@/lib/hq/flags";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Billing settings" };

const dollars = (cents: number) => (cents / 100).toFixed(2);

// Owners and admins only. Anyone else gets a 404, as for a page that does not exist; the database refuses staff the row as well.
export default async function BillingSettingsPage({ params }: PageProps<"/clients/[clientId]/settings/billing">) {
  const client = await getClient(parseId((await params).clientId));
  if (!canManageBilling(await getMemberRoles(), client.agency_id)) notFound();
  const supabase = await createServerSupabase();
  const billing = row(await supabase.from("client_billing").select("*").eq("client_id", client.id).maybeSingle(), "load the billing record");
  // No record yet: the defaults the database would give.
  const values = {
    billing_status: billing && isBillingStatus(billing.billing_status) ? billing.billing_status : "active",
    monthly_fee: dollars(billing?.monthly_fee_cents ?? 0),
    setup_fee: dollars(billing?.setup_fee_cents ?? 0),
    term_months: billing?.term_months?.toString() ?? "",
    started_on: billing?.started_on ?? "",
    went_live_on: billing?.went_live_on ?? "",
    term_ends_on: billing?.term_ends_on ?? "",
    notes: billing?.notes ?? "",
  };
  return <BillingForm clientId={client.id} values={values} />;
}
