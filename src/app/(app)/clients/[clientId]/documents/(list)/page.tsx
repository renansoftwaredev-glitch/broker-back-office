import { FileSignature, SearchX } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { SigningTable } from "@/components/signing-events";
import { SelectField } from "@/components/text-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { getClient, getDemoClient, param, parseId, rows, signingRows } from "@/lib/data/load";
import { DEMO_WORDS } from "@/lib/demo/words";
import { formatCount, formatDateTime } from "@/lib/format";
import { filterStatuses, SIGNING_FILTERS } from "@/lib/signing/state";
import { createServerSupabase } from "@/lib/supabase/server";
import { INTROS } from "@/lib/page-intros";

export const metadata = { title: "Documents" };

const LIMIT = 200;

// The client's documents sent for signature (engine Task 84b): newest first, by status. A document is sent from its contact or deal; a
// request whose email has not gone says so in words, with Send again. Row-level security limits the list to clients the member reaches.
export default async function DocumentsPage({ params, searchParams }: PageProps<"/clients/[clientId]/documents">) {
  const clientId = parseId((await params).clientId);
  const asked = param((await searchParams).status);
  const statuses = filterStatuses(asked);
  const filter = statuses ? asked : "";
  const supabase = await createServerSupabase();
  const [client, list, bulkRows, demo] = await Promise.all([
    getClient(clientId),
    signingRows(supabase, clientId, {}, statuses, LIMIT),
    // Task 87: the latest sends to many
    supabase.from("signing_bulk_sends").select("id, title, selection_label, total, created_at, paused_at").eq("client_id", clientId).order("created_at", { ascending: false }).limit(5),
    getDemoClient(clientId), // DS-10 (C551): a typed demo client sends nothing: no Send to many, and the reason in its place
  ]);
  const bulks = rows(bulkRows, "load the sends to many");
  const base = `/clients/${clientId}/documents`;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Documents"
        intro={INTROS.documents}
        // Task 85b; Task 87: Send to many
        actions={
          <>
            <AppLink href={`${base}/templates`} className="text-sm">Templates</AppLink>
            {demo ? (
              <span className="meta">{DEMO_WORDS.noLive}</span>
            ) : (
              <AppLink href={`${base}/bulk/new`} className={buttonVariants({ variant: "outline" }) + " no-underline"}>
                Send to many
              </AppLink>
            )}
          </>
        }
      />
      {bulks.length > 0 && (
        <section aria-labelledby="bulk-sends" className="card flex flex-col gap-3 p-4">
          <h2 id="bulk-sends" className="section-title">Sent to many</h2>
          <ul className="flex flex-col divide-y">
            {bulks.map((b) => (
              <li key={b.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 [overflow-wrap:anywhere]">
                <AppLink href={`${base}/bulk/${b.id}`}>{`${b.title} to ${formatCount(b.total)} ${b.total === 1 ? "contact" : "contacts"}`}</AppLink>
                <span className="meta">{`${b.selection_label}. ${formatDateTime(b.created_at, client.timezone)}${b.paused_at ? ". Paused" : ""}`}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <form aria-label="Filter documents" action={base} method="get" className="flex flex-wrap items-end gap-3">
        <SelectField label="Status" id="status" defaultValue={filter}>
          {SIGNING_FILTERS.map(([value, words]) => (
            <option key={value} value={value}>{words}</option>
          ))}
        </SelectField>
        <Button type="submit" variant="secondary">Apply</Button>
        {filter && <AppLink href={base} className="self-center text-sm">Clear filter</AppLink>}
      </form>
      {list.length === 0 ? (
        filter ? (
          <EmptyState icon={SearchX} title="No documents with this status">Choose another status, or clear the filter.</EmptyState>
        ) : (
          <EmptyState icon={FileSignature} title="No documents sent yet">Open a contact or a deal and choose Send for signature.</EmptyState>
        )
      ) : (
        <div className="card p-4">
          <SigningTable clientId={clientId} rows={list} timeZone={client.timezone} caption="Documents sent for signature" />
          {list.length === LIMIT && <p className="meta mt-3">Showing the latest {LIMIT}.</p>}
        </div>
      )}
    </div>
  );
}
