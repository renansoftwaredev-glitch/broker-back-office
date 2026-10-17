import { notFound } from "next/navigation";
import { FundingOnly } from "@/components/funding-only";
import { FeeDefaultForm } from "@/components/funding/fee-default-form";
import { getClient, getClientPowers, parseId, row } from "@/lib/data/load";
import { feePercent } from "@/lib/funding/money";
import { DEFAULT_FEE_BP } from "@/lib/funding/thresholds";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Fee settings" };

// The funding client's default fee (Funding Task 36, FR59), which Mark funded starts from. Funding clients only, and owners and admins
// holding the money power (after MFA) only: anyone else gets a 404, and the database refuses the row and the change as well. It sits in
// Settings with the other owner-and-admin pages (Access, Billing) because it is a setting of the client account, not a figure of the day;
// Funding HQ stays a read-out of the numbers.
export default async function FeeSettingsPage({ params }: PageProps<"/clients/[clientId]/settings/fees">) {
  const id = parseId((await params).clientId);
  const [client, powers] = await Promise.all([getClient(id), getClientPowers(id)]); // the powers need only the id: one round trip, not two
  if (client.pack_key !== "funding") return <FundingOnly clientId={client.id} what="Default fees" />;
  if (!powers.admin || !powers.money) notFound();
  const supabase = await createServerSupabase();
  const saved = row(await supabase.from("client_fee_defaults").select("fee_bp").eq("client_id", client.id).maybeSingle(), "load the client fee");
  return <FeeDefaultForm clientId={client.id} fee={feePercent(saved?.fee_bp ?? DEFAULT_FEE_BP)} />;
}
