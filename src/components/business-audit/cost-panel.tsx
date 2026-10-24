import { dayWords, formatCount as count } from "@/lib/format";
import { type AuditCosts, GOOGLE_PRICES } from "@/lib/business-audit/costs";
import { formatMoney } from "@/lib/money";

const fromMicrocents = (microcents: number) => formatMoney(microcents / 1_000_000);

// The audit cost panel (Audit Task 15; spec §12) on the audits list, for owners and admins: this month's audits against the monthly limit,
// the answer sample's measured cost, this account's AI use, and Google's calls by kind against its free amounts, each price with its source.
export function CostPanel({ costs }: { costs: AuditCosts }) {
  const { audits, answers, ai, google, view_cost_centicents: view } = costs;
  return (
    <section aria-labelledby="audit-costs" className="card flex min-w-0 flex-col gap-4 p-5">
      <div className="flex flex-col gap-1">
        <h2 id="audit-costs" className="section-title">Costs this month</h2>
        <p className="meta">This calendar month in UTC, as the audit limit and Google count it. Only owners and admins see this.</p>
      </div>
      <dl className="grid gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-1">
          <dt className="meta">Audits started</dt>
          <dd className="font-medium tabular-nums">{`${count(audits.started)} of ${count(audits.cap)}`}</dd>
          <dd className="meta">The monthly limit; deleted audits still count.</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="meta">Assistant answers, per audit</dt>
          <dd className="font-medium tabular-nums">{answers.average_microcents === null ? "None ran yet" : `About ${fromMicrocents(answers.average_microcents)}`}</dd>
          <dd className="meta">{answers.samples === 0 ? "Measured once a sample runs." : `Measured on ${count(answers.samples)} ${answers.samples === 1 ? "sample" : "samples"}: the AI and its searches.`}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="meta">AI use on this account</dt>
          <dd className="font-medium tabular-nums">
            {ai.cap_cents === null ? fromMicrocents(ai.used_microcents) : `${fromMicrocents(ai.used_microcents)} of the ${formatMoney(ai.cap_cents)} monthly limit`}
          </dd>
          <dd className="meta">Every AI feature of this account, the answer sample&apos;s searches included.</dd>
        </div>
      </dl>
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">Google calls</h3>
        <ul className="flex flex-col divide-y rounded-md border">
          {google.map((g) => (
            <li key={g.sku} className="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
              <span className="font-medium [overflow-wrap:anywhere]">{g.name}</span>
              <span className="text-sm tabular-nums">
                {`${count(g.calls)} of ${count(g.free)} free calls; then ${formatMoney(g.cents_per_1000)} per 1,000. `}
                <strong>{g.over ? `Billed now: about ${formatMoney(g.cents_per_1000 / 1000)} a call.` : "Free so far."}</strong>
              </span>
            </li>
          ))}
        </ul>
        {view !== null && (
          <p className="text-sm font-medium">{`Google data is now billed at about ${formatMoney(view / 100)} per view (the listing's details and the nearby places).`}</p>
        )}
        <p className="meta">
          Free amounts and prices from{" "}
          <a href={GOOGLE_PRICES.url} className="inline-flex min-h-6 items-center underline underline-offset-4 hover:no-underline">Google&apos;s Maps pricing page</a>
          {`, read ${dayWords(GOOGLE_PRICES.checked)}. Google counts each kind of call apart.`}
        </p>
      </div>
    </section>
  );
}
