import { LoadStateRules, StateRulesTable } from "@/components/funding/rules-forms";
import { PageHeader } from "@/components/page-header";
import { administeredAgencies } from "@/lib/data/administered";
import { rows } from "@/lib/data/load";
import { dayWords } from "@/lib/format";
import { capText, PRODUCT_LABELS, type Product, stateName } from "@/lib/funding/rules";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "State rules" };

const host = (url: string) => (URL.canParse(url) ? new URL(url).host : url);

// The agency's state commercial-financing disclosure rules (Funding Task 17): each one as the research states it, with its source and the
// day it was last verified; one table row per rule that opens the rest of it (Task 98-4d). Owners and admins read them and load them from the research; anyone else gets a 404. The page states facts:
// it neither warns nor holds anything up (ruling FR36).
export default async function StateRulesPage() {
  // ponytail: one agency per user today, so the first owner (else admin) membership is the agency; an agency picker comes with multi-agency users.
  const role = (await administeredAgencies())[0]!;
  const supabase = await createServerSupabase();
  const rules = rows(
    await supabase
      .from("state_rules")
      .select("id, state, law, products, max_amount_cents, max_inclusive, broker_registration, disclosure_by, retention_years, source_url, last_verified_on, notes")
      .eq("agency_id", role.agency_id)
      .order("state")
      .order("law"),
    "load the state rules",
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="State rules"
        intro="The state commercial financing disclosure laws from the compliance research, each with its source and the day it was last verified."
        actions={<LoadStateRules />}
      />
      {rules.length === 0 ? (
        <p className="meta">No state rules loaded yet.</p>
      ) : (
        // Task 98-4d: one row per rule, each opening its details; the words are the rules' own
        <StateRulesTable
          rules={rules.map((rule) => ({
            id: rule.id,
            state: stateName(rule.state),
            law: rule.law,
            brokers: rule.broker_registration ? "Yes" : "No",
            covered: capText(rule),
            verified: dayWords(rule.last_verified_on),
            facts: [
              ["Law", rule.law],
              ["Offers covered", capText(rule)],
              ["Products", rule.products.map((p) => PRODUCT_LABELS[p as Product] ?? p).join(", ")],
              ["Who discloses", rule.disclosure_by ?? "Not stated"],
              ["Brokers register", rule.broker_registration ? "Yes" : "No"],
              // a keep period is in the research's summary table for CA and NY only (Texas's transaction-file rule sits outside it, CD §3.2)
              ["Disclosures kept", rule.retention_years === null ? "Not in the summary table" : `${rule.retention_years} years`],
              ["Notes", rule.notes ?? "None"],
            ],
            source: { url: rule.source_url, host: host(rule.source_url) },
          }))}
        />
      )}
    </div>
  );
}
