import { notFound } from "next/navigation";
import { ClientPlanForm, OwnAccountForm } from "@/components/client-plan-form";
import { SettingsHead } from "@/components/page-header";
import { AiUse, UsageNotice } from "@/components/usage-notice";
import { canManageBilling, getAgencyRole, getClient, getMemberRoles, parseId, row } from "@/lib/data/load";
import { getEntitlements } from "@/lib/plans/entitlements";
import { AI_TIERS, defaultFeeChoice, moduleReason, newClientNotice, offerSetup, planFeeCents } from "@/lib/plans/setup";
import { loadOfferState, UNREADABLE_OFFER } from "@/lib/proposals/load";
import { MODULE_KEYS, MODULES } from "@/lib/proposals/modules";
import { DEFAULT_OFFER, PLAN_KEYS, type PlanKey } from "@/lib/proposals/offer";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Plan" };

// The client's plan, add-ons, AI add-on and monthly fee (plans spec §6.2, §10), and what is on now. Owners and admins only: anyone else gets
// a 404, as for a page that does not exist; the database refuses staff the plan row and its functions as well. With no saved offer the
// launch setup is shown, as the database reads it. The New client form sends someone here with ?notice=plan or ?notice=own when the client
// was created but its plan was not set; the notice shows only while it is still true (newClientNotice), and any other value shows nothing.
export default async function PlanSettingsPage({ params, searchParams }: PageProps<"/clients/[clientId]/settings/plan">) {
  const client = await getClient(parseId((await params).clientId));
  if (!canManageBilling(await getMemberRoles(), client.agency_id)) notFound();
  const owner = (await getAgencyRole(client.agency_id)) === "owner";
  const supabase = await createServerSupabase();
  const [{ offer, unreadable }, planRow, locationRows, billing, entitlements] = await Promise.all([
    loadOfferState(supabase, client.agency_id),
    supabase.from("client_plans").select("plan_key, addons, ai_tier, internal").eq("client_id", client.id).maybeSingle(),
    supabase.from("locations").select("id", { count: "exact", head: true }).eq("client_id", client.id),
    supabase.from("client_billing").select("monthly_fee_cents").eq("client_id", client.id).maybeSingle(),
    getEntitlements(client.id),
  ]);
  const held = row(planRow, "load the plan") ?? { plan_key: null, addons: [], ai_tier: null, internal: false };
  row(locationRows, "count the locations"); // throws on an error; the count itself comes with the response
  const locations = Math.max(1, locationRows.count ?? 0); // a client with no location is priced as one (FR73)
  const current = row(billing, "load the monthly fee")?.monthly_fee_cents ?? null;

  const priced = offer ?? DEFAULT_OFFER;
  const setup = offerSetup(priced);
  const saved = {
    plan_key: PLAN_KEYS.find((key) => key === held.plan_key) ?? null,
    addons: MODULE_KEYS.filter((key) => held.addons.includes(key)),
    ai_tier: AI_TIERS.find((tier) => tier === held.ai_tier) ?? null,
  };
  const notice = newClientNotice((await searchParams).notice, { plan_key: saved.plan_key, internal: held.internal });
  const planName = (key: PlanKey) => ({ name: priced.plans[key].name, setup_cents: priced.plans[key].setup_cents });
  const plans = { starter: planName("starter"), growth: planName("growth"), complete: planName("complete") };
  // The fee the saved setup makes decides which fee choice the form starts on: a fee set by hand is kept unless the person changes it. With
  // saved prices that do not read, the plan price shown is a guess, so the fee starts on "keep".
  const startFee = unreadable ? "keep" : defaultFeeChoice(current, planFeeCents(setup, saved, locations), locations);

  return (
    <div className="flex flex-col gap-6">
      <SettingsHead slug="plan" />
      {/* the allowance from 80% (Task 96e, decision 3; from 90% the client layout shows it on every page) */}
      <UsageNotice usage={entitlements.usage} band="near" />
      {notice && <p role="status" className="card max-w-3xl p-4 text-sm font-medium">{notice}</p>}
      {unreadable && <p className="card max-w-3xl p-4 text-sm font-medium">{UNREADABLE_OFFER}</p>}
      {held.internal ? (
        <p className="max-w-3xl text-sm">{"This is the platform's own business account: every module is on and nothing is capped."}</p>
      ) : (
        saved.plan_key === null && <p className="max-w-3xl text-sm">No plan yet: only the CRM and automations are on.</p>
      )}
      <ClientPlanForm clientId={client.id} setup={setup} plans={plans} saved={saved} internal={held.internal} locations={locations} currentFee={current} startFee={startFee} />
      {owner && <OwnAccountForm clientId={client.id} internal={held.internal} />}
      <section aria-labelledby="on-now" className="flex max-w-3xl flex-col gap-3">
        <h2 id="on-now" className="section-title">On now</h2>
        <div className="card overflow-x-auto">
          <table className="data-table">
            <caption className="sr-only">Modules and why each is on</caption>
            <thead>
              <tr>
                <th scope="col">Module</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {MODULE_KEYS.map((key) => {
                const why = moduleReason(setup, held, key);
                // A module not live yet is switched on but nothing of it is usable.
                return (
                  <tr key={key}>
                    <th scope="row">{MODULES[key].name}</th>
                    <td>{why === null ? "Not in the plan" : MODULES[key].status === "planned" ? `${why}, coming soon` : why}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <h2 className="section-title mt-3">AI use this month</h2>
        <AiUse usage={entitlements.usage} />
      </section>
    </div>
  );
}
