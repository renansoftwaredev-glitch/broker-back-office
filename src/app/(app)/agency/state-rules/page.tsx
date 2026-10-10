import { notFound } from "next/navigation";
import { LoadStateRules } from "@/components/funding/rules-forms";
import { getMemberRoles, rows } from "@/lib/data/load";
import { capText, PRODUCT_LABELS, type Product, stateName } from "@/lib/funding/rules";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "State rules" };

// A date column ("2026-10-08") as "Oct 8, 2026": a calendar day, so read in UTC.
const day = (iso: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(iso));
const host = (url: string) => (URL.canParse(url) ? new URL(url).host : url);

// The agency's state commercial-financing disclosure rules (Funding Task 17): each one as the research states it, with its source and the
// day it was last verified. Owners and admins read them and load them from the research; anyone else gets a 404. The page states facts:
// it neither warns nor holds anything up (ruling FR36).
export default async function StateRulesPage() {
  const roles = await getMemberRoles();
  // ponytail: one agency per user today, so the first owner (else admin) membership is the agency; an agency picker comes with multi-agency users.
  const role = roles.find((m) => m.role === "owner") ?? roles.find((m) => m.role === "admin");
  if (!role) notFound();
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
      <h1 className="page-title">State rules</h1>
      <div className="flex max-w-3xl flex-col gap-3">
        <p className="text-sm">
          The state commercial financing disclosure laws from the compliance research, each with its source and the day it was last verified.
          Loading adds the states not loaded yet; a rule already here is left as it is.
        </p>
        <LoadStateRules />
      </div>
      {rules.length === 0 ? (
        <p className="meta">No state rules loaded yet.</p>
      ) : (
        rules.map((rule) => {
          const facts: [string, string][] = [
            ["Law", rule.law],
            ["Offers covered", capText(rule)],
            ["Products", rule.products.map((p) => PRODUCT_LABELS[p as Product] ?? p).join(", ")],
            ["Who discloses", rule.disclosure_by ?? "Not stated"],
            ["Brokers register", rule.broker_registration ? "Yes" : "No"],
            // a keep period is in the research's summary table for CA and NY only (Texas's transaction-file rule sits outside it, CD §3.2)
            ["Disclosures kept", rule.retention_years === null ? "Not in the summary table" : `${rule.retention_years} years`],
            ["Notes", rule.notes ?? "None"],
          ];
          return (
            <section key={rule.id} aria-labelledby={`rule-${rule.id}`} className="card flex max-w-4xl flex-col gap-3 p-5">
              <h2 id={`rule-${rule.id}`} className="section-title">
                {stateName(rule.state)}
              </h2>
              <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[150px_minmax(0,1fr)]">
                {facts.map(([label, value]) => (
                  <div key={label} className="contents">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="min-w-0 [overflow-wrap:anywhere]">{value}</dd>
                  </div>
                ))}
              </dl>
              <p className="meta">
                Source:{" "}
                <a href={rule.source_url} className="underline underline-offset-2">
                  {host(rule.source_url)}
                </a>
                {` · Last verified ${day(rule.last_verified_on)}`}
              </p>
            </section>
          );
        })
      )}
    </div>
  );
}
