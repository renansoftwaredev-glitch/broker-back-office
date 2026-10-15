import { notFound } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { PageHeader } from "@/components/page-header";
import { BulkSendControls } from "@/components/signing-buttons";
import { contactName } from "@/lib/contacts/phone";
import { windowWords } from "@/lib/automation/describe";
import { getClient, getClientPowers, one, param, parseId, row, rows, signingEmailStates } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { formatCount, formatDateTime } from "@/lib/format";
import { BULK_GROUPS, type BulkGroup, type BulkItem, bulkCounts, bulkItemState } from "@/lib/signing/bulk";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Send to many" };

// The colour of each group, always beside its words (direction section 6: never colour alone)
const TONE: Record<BulkGroup, { bar: string; chip: string }> = {
  sent: { bar: "bg-success", chip: "bg-success-soft text-success" },
  window: { bar: "bg-brand", chip: "bg-brand-soft text-brand-strong" },
  queued: { bar: "bg-muted-foreground/40", chip: "bg-secondary text-secondary-foreground" },
  failed: { bar: "bg-destructive", chip: "bg-destructive-soft text-destructive" },
  // fix round 1 (Minor 5): an outlined fill, so skipped never reads as empty track
  skipped: { bar: "bg-muted-foreground/20 outline outline-1 -outline-offset-1 outline-muted-foreground/60", chip: "bg-secondary text-secondary-foreground" },
};
const renderedAt = () => Date.now(); // read when the page is rendered, which is on every request (it refreshes itself while sending)
const SHOW = [
  ["", "All"],
  ["failed", "Not sent"],
  ["skipped", "Skipped"],
] as const;

// A bulk send's progress (Task 87, EN175): how many went, wait for the send window, wait to go, were not sent or were skipped, as a bar and
// in words; then each contact with their status, when and why, and a link to their own document. The engine keeps sending when the page is
// closed; while anything waits to go the page refreshes itself (BulkSendControls), and owners and admins pause and resume it. Row-level
// security decides what the member reads.
export default async function BulkProgressPage({ params, searchParams }: PageProps<"/clients/[clientId]/documents/bulk/[bulkId]">) {
  const route = await params;
  const clientId = parseId(route.clientId);
  const bulkId = parseId(route.bulkId);
  const asked = param((await searchParams).show);
  const show = SHOW.some(([value]) => value === asked) ? asked : "";
  const supabase = await createServerSupabase();
  const [client, powers, team, bulkResult, itemResult] = await Promise.all([
    getClient(clientId),
    getClientPowers(clientId),
    getClientTeam(clientId),
    supabase.from("signing_bulk_sends").select("id, title, selection_label, total, paused_at, created_by, created_at, send_window").match({ client_id: clientId, id: bulkId }).maybeSingle(),
    supabase
      .from("signing_bulk_items")
      .select("id, contact_id, status, reason, not_before, request_id, contacts(first_name, last_name, email, phone), signing_requests(status)")
      .match({ client_id: clientId, bulk_id: bulkId })
      .order("id")
      .limit(500),
  ]);
  const bulk = row(bulkResult, "load the bulk send") ?? notFound();
  const found = rows(itemResult, "load the contacts of the bulk send");
  const states = await signingEmailStates(supabase, clientId, found.flatMap((i) => (i.request_id ? [i.request_id] : [])));
  const now = renderedAt();
  const items: (BulkItem & { state: ReturnType<typeof bulkItemState> })[] = found.map((i) => {
    const contact = one(i.contacts);
    const item: BulkItem = {
      id: i.id,
      contact_id: i.contact_id,
      contact: contact ? contactName(contact) : "Contact deleted",
      status: i.status as BulkItem["status"],
      reason: i.reason,
      not_before: i.not_before,
      request_id: i.request_id,
      request_status: one(i.signing_requests)?.status ?? null,
      email: i.request_id ? (states.get(i.request_id) ?? null) : null,
    };
    return { ...item, state: bulkItemState(item, now) };
  });
  const counts = bulkCounts(items, now);
  const listed = show ? items.filter((i) => i.state.group === show) : items;
  const by = team.find((m) => m.userId === bulk.created_by)?.email ?? "a former team member";
  const hours = bulk.send_window as { weekdays: number[]; start: string; end: string } | null;
  const base = `/clients/${clientId}/documents/bulk/${bulkId}`;
  const when = (iso: string) => formatDateTime(iso, client.timezone);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        back={{ href: `/clients/${clientId}/documents`, label: "Documents" }}
        title={`${bulk.title} to ${formatCount(bulk.total)} ${bulk.total === 1 ? "contact" : "contacts"}`}
        meta={`${bulk.selection_label}. Started ${when(bulk.created_at)} by ${by}.`}
        actions={<BulkSendControls clientId={clientId} bulkId={bulkId} paused={bulk.paused_at !== null} canManage={powers.admin} active={counts.queued > 0 && bulk.paused_at === null} />}
      />

      <section aria-labelledby="bulk-progress" className="card flex min-w-0 flex-col gap-4 p-5">
        <h2 id="bulk-progress" className="section-title">Progress</h2>
        <div aria-hidden="true" className="flex h-2.5 overflow-hidden rounded-full bg-secondary">
          {BULK_GROUPS.map(({ group }) =>
            counts[group] > 0 ? <span key={group} className={TONE[group].bar} style={{ width: `${(counts[group] / Math.max(items.length, 1)) * 100}%` }} /> : null,
          )}
        </div>
        <div role="status">
          <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {BULK_GROUPS.map(({ group, words }) => (
              <li key={group} className="flex items-center gap-1.5">
                <span aria-hidden="true" className={`size-2.5 rounded-sm ${TONE[group].bar}`} />
                {words} <span className="font-semibold tabular-nums">{formatCount(counts[group])}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="meta">
          {bulk.paused_at
            ? `Paused ${when(bulk.paused_at)}. Nothing more goes out until it is resumed; documents already sent are not touched.`
            : "This keeps going if you close the page."}{" "}
          {hours ? `Emails go out ${windowWords(hours)}, in each contact's time zone.` : "Emails go out as soon as the sending rules allow."}
        </p>
      </section>

      <section aria-labelledby="bulk-contacts" className="card flex min-w-0 flex-col gap-4 p-5">
        <h2 id="bulk-contacts" className="section-title">Each contact</h2>
        <nav aria-label="Show" className="flex flex-wrap gap-2">
          {SHOW.map(([value, words]) => {
            const n = value === "" ? items.length : counts[value as BulkGroup];
            return (
              <AppLink
                key={value}
                href={value ? `${base}?show=${value}` : base}
                aria-current={show === value ? "page" : undefined}
                className="inline-flex min-h-8 items-center rounded-full border px-3 text-sm font-medium no-underline aria-[current=page]:border-primary aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground"
              >
                {`${words} ${formatCount(n)}`}
              </AppLink>
            );
          })}
        </nav>
        {listed.length === 0 ? (
          <p className="meta">Nobody here.</p>
        ) : (
          <div className="-mx-2 overflow-x-auto [&_.data-table_:is(th,td)]:px-2">
            <table className="data-table">
              <caption className="sr-only">Each contact of this bulk send</caption>
              <thead>
                <tr>
                  {["Contact", "Status", "When", "Why"].map((heading, i) => (
                    <th key={heading} scope="col" className={i > 1 ? "max-md:hidden" : undefined}>{heading}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {listed.map((item) => (
                  <tr key={item.id}>
                    <th scope="row" className="min-w-36 [overflow-wrap:anywhere]">
                      {item.request_id ? (
                        <AppLink href={`/clients/${clientId}/documents/${item.request_id}`}>{item.contact}</AppLink>
                      ) : item.contact_id ? (
                        <AppLink href={`/clients/${clientId}/contacts/${item.contact_id}`}>{item.contact}</AppLink>
                      ) : (
                        item.contact
                      )}
                    </th>
                    <td className="min-w-40">
                      <span className={`inline-flex min-h-6 items-center rounded-full px-2 text-xs font-medium ${TONE[item.state.group].chip}`}>{item.state.words}</span>
                      {/* on a phone the when and the why sit under the status (their columns are hidden) */}
                      {(item.state.at || item.state.why) && (
                        <span className="meta mt-1 block [overflow-wrap:anywhere] md:hidden">
                          {[item.state.at ? `Goes out ${when(item.state.at)}` : "", item.state.why ?? ""].filter(Boolean).join(". ")}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap tabular-nums max-md:hidden">{item.state.at ? `Goes out ${when(item.state.at)}` : ""}</td>
                    <td className="min-w-48 [overflow-wrap:anywhere] max-md:hidden">{item.state.why ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
