import { Plus, ShieldCheck } from "lucide-react";
import { notFound } from "next/navigation";
import { Collapsible } from "@/components/collapsible";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { IncidentForm, type IncidentRow, NoticesForm } from "@/components/funding/rules-forms";
import { getMemberRoles, rows } from "@/lib/data/load";
import { dayWords, formatCount } from "@/lib/format";
import { isRecord } from "@/lib/record";
import { consumersText, noticeDeadlines } from "@/lib/funding/incidents";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Incidents" };

const counts = (value: unknown): Record<string, number> =>
  isRecord(value)
    ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === "number"))
    : {};
const dates = (value: unknown): Record<string, string> =>
  isRecord(value)
    ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
    : {};

// The incident register (Funding Task 17; research CD §11.2 V9). Owners only: anyone else gets a 404, as for a page that does not exist,
// and the database shows them no incident. Each incident lists the notices its counts call for, each due 30 days after discovery, with
// the basis of each and the day it was sent. A notice the research gives no 30-day clock for shows what it does give instead.
export default async function IncidentsPage() {
  const owner = (await getMemberRoles()).find((m) => m.role === "owner");
  if (!owner) notFound();
  const supabase = await createServerSupabase();
  const incidents = rows(
    await supabase
      .from("security_incidents")
      .select("id, discovered_on, summary, consumers_by_state, texas_registrant, notices")
      .eq("agency_id", owner.agency_id)
      .order("discovered_on", { ascending: false })
      .order("id", { ascending: false }),
    "load the incidents",
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Incidents"
        intro="Security incidents and the notices each one calls for, counted from the consumers affected in each state."
        meta="Only owners see this page."
        actions={
          <a href="#record-incident" className={buttonVariants()}>
            <Plus aria-hidden="true" />
            Record an incident
          </a>
        }
      />
      {/* the header's button goes to the form: the browser opens the closed disclosure around its target */}
      <div className="max-w-3xl">
        <Collapsible title="Record an incident">
          <div id="record-incident" className="scroll-mt-24">
            <IncidentForm incident={null} />
          </div>
        </Collapsible>
      </div>
      {incidents.length === 0 ? (
        <EmptyState icon={ShieldCheck} title="No incidents recorded">When one happens, record it here and the notices it calls for are listed with their due dates.</EmptyState>
      ) : (
        incidents.map((row) => {
          const incident: IncidentRow = { ...row, consumers_by_state: counts(row.consumers_by_state) };
          const sent = dates(row.notices);
          const due = noticeDeadlines(incident);
          const total = Object.values(incident.consumers_by_state).reduce((sum, n) => sum + n, 0);
          const id = `incident-${row.id}`;
          return (
            <section key={row.id} aria-labelledby={id} className="card flex max-w-4xl flex-col gap-3 p-5">
              <h2 id={id} className="section-title">{`Discovered ${dayWords(row.discovered_on)}`}</h2>
              <p className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{row.summary}</p>
              <p className="meta">
                {`${formatCount(total)} consumers${total > 0 ? `: ${consumersText(incident.consumers_by_state)}` : ""}`}
                {row.texas_registrant ? " · Registered with the Texas OCCC" : ""}
              </p>
              {due.length === 0 ? (
                <p className="text-sm">No notice in this register is due for these counts.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="data-table">
                    <caption className="sr-only">Notices due</caption>
                    <thead>
                      <tr>
                        {["Recipient", "Due (30 days after discovery)", "Sent", "Basis"].map((heading) => (
                          <th key={heading} scope="col">
                            {heading}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {due.map((notice) => (
                        <tr key={notice.recipient}>
                          <th scope="row">{notice.recipient}</th>
                          <td className={notice.due_on ? "whitespace-nowrap" : undefined}>{notice.due_on ? dayWords(notice.due_on) : notice.due_note}</td>
                          <td className="whitespace-nowrap">{sent[notice.recipient] ? `Sent ${dayWords(sent[notice.recipient]!)}` : "Not sent"}</td>
                          <td className="min-w-64 text-sm">{notice.basis}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {due.length > 0 && (
                <Collapsible flat title="Record notices sent">
                  <NoticesForm id={row.id} due={due.map((d) => ({ recipient: d.recipient, sent_on: sent[d.recipient] ?? "" }))} />
                </Collapsible>
              )}
              <Collapsible flat title="Edit this incident">
                <IncidentForm incident={incident} />
              </Collapsible>
            </section>
          );
        })
      )}
    </div>
  );
}
