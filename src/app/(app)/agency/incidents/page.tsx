import { notFound } from "next/navigation";
import { Collapsible } from "@/components/collapsible";
import { IncidentForm, type IncidentRow, NoticesForm } from "@/components/funding/rules-forms";
import { getMemberRoles, rows } from "@/lib/data/load";
import { formatCount } from "@/lib/format";
import { consumersText, noticeDeadlines } from "@/lib/funding/incidents";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Incidents" };

// A date column ("2026-10-09") as "Oct 9, 2026": a calendar day, so read in UTC.
const day = (iso: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(iso));
const counts = (value: unknown): Record<string, number> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === "number"))
    : {};
const dates = (value: unknown): Record<string, string> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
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
      <h1 className="page-title">Incidents</h1>
      <p className="max-w-3xl text-sm">
        Security incidents and the notices each one calls for, counted from the consumers affected in each state. Only owners see this page.
      </p>
      <div className="max-w-3xl">
        <Collapsible title="Record an incident">
          <IncidentForm incident={null} />
        </Collapsible>
      </div>
      {incidents.length === 0 ? (
        <p className="meta">No incidents recorded.</p>
      ) : (
        incidents.map((row) => {
          const incident: IncidentRow = { ...row, consumers_by_state: counts(row.consumers_by_state) };
          const sent = dates(row.notices);
          const due = noticeDeadlines(incident);
          const total = Object.values(incident.consumers_by_state).reduce((sum, n) => sum + n, 0);
          const id = `incident-${row.id}`;
          return (
            <section key={row.id} aria-labelledby={id} className="card flex max-w-4xl flex-col gap-3 p-5">
              <h2 id={id} className="section-title">{`Discovered ${day(row.discovered_on)}`}</h2>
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
                          <td className={notice.due_on ? "whitespace-nowrap" : undefined}>{notice.due_on ? day(notice.due_on) : notice.due_note}</td>
                          <td className="whitespace-nowrap">{sent[notice.recipient] ? `Sent ${day(sent[notice.recipient]!)}` : "Not sent"}</td>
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
