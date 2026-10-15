import { Info } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { DonePanel, EmailCard, RecoveredPanel, ResultsBand, type ResultLinks, SourcesPanel, TimePanel } from "@/components/results-panels";
import { SelectField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { getClient, param, parseId } from "@/lib/data/load";
import { loadResults } from "@/lib/results/load";
import { addMonths, monthChoices, monthName, monthWords, readMonth, sourceKey } from "@/lib/results/month";
import { addDays, cityOf } from "@/lib/time";

export const metadata = { title: "Results" };

// Monthly results (engine Task 91, EN224): what the CRM did for the client in a month, from its own records, beside the month before:
// leads by first-touch source and (money) the revenue their paid invoices brought, money recovered, what was done for it, and the time
// given back as a labelled [A] estimate. The month is the client's own calendar month; the last full one shows first. Every member who
// reaches the client sees it; the money lines only with the money power (EN10: results_month leaves them null otherwise).
export default async function ResultsPage({ params, searchParams }: PageProps<"/clients/[clientId]/results">) {
  const client = await getClient(parseId((await params).clientId));
  const now = new Date(); // read when the page is rendered, which is on every request
  const month = readMonth(param((await searchParams).month), now, client.timezone);
  const { now: results, before, email } = await loadResults(client.id, month);
  const base = `/clients/${client.id}`;
  const first = `${month}-01`;
  const last = addDays(`${addMonths(month, 1)}-01`, -1);
  const links: ResultLinks = {
    leads: (source) => {
      const q = new URLSearchParams({ leads: month });
      if (source === null) q.set("nosource", "1");
      else if (source !== undefined) q.set("source", sourceKey(source)); // the words never go into an address
      return `${base}/contacts?${q}`;
    },
    payments: `${base}/invoices?from=${first}&to=${last}#transactions-title`,
    funding: `${base}/funding`,
  };
  const choices = monthChoices(now, client.timezone);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Results"
        intro={`What Trifecta did for ${client.name} in ${monthWords(month)}, counted from your own records.`}
        meta={`${monthName(month)} 1 to ${Number(last.slice(8))}, ${cityOf(client.timezone)} time, beside ${monthName(addMonths(month, -1))}.${month === choices[0]!.value ? " This month so far." : ""}`}
        actions={
          <form method="get" aria-label="Choose a month" className="flex items-end gap-2 max-md:w-full">
            <div className="w-52 max-md:flex-1">
              <SelectField label="Month" id="month" name="month" defaultValue={month}>
                {choices.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </SelectField>
            </div>
            <Button type="submit" variant="outline">Show</Button>
          </form>
        }
      />
      <ResultsBand results={results} before={before} month={month} links={links} />
      {!results.money && (
        <p className="flex items-start gap-2 text-[0.8125rem] leading-5 text-muted-foreground">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          Money lines are shown to owners, admins and staff with the money permission.
        </p>
      )}
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <SourcesPanel results={results} before={before} month={month} links={links} />
          <RecoveredPanel results={results} before={before} month={month} links={links} />
        </div>
        <DonePanel results={results} before={before} month={month} />
      </div>
      <TimePanel results={results} month={month} />
      <EmailCard clientId={client.id} email={email} timeZone={client.timezone} connectHref={`${base}/settings/connections`} />
    </div>
  );
}
