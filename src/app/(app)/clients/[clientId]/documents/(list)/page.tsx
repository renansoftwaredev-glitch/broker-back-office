import { FileSignature, SearchX } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { SigningCards } from "@/components/signing-cards";
import { SelectField, TextField } from "@/components/text-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { getClient, getDemoClient, parseId, rows, signingCards } from "@/lib/data/load";
import { DEMO_WORDS } from "@/lib/demo/words";
import { formatCount, formatDateTime } from "@/lib/format";
import { cardFilters, SIGNING_FILTERS } from "@/lib/signing/state";
import { createServerSupabase } from "@/lib/supabase/server";
import { INTROS } from "@/lib/page-intros";

export const metadata = { title: "Documents" };

const LIMIT = 100;

// The client's documents sent for signature (engine Task 84b): newest first. A document is sent from its contact or deal; a request whose
// email has not gone says so in words, with Send again. Row-level security limits the list to clients the member reaches. Task ES-2b (item
// 4): each request is a card (title, kind, signers with their state, deadline, last activity, next step), with filters for the status, a
// signer's name or email, the day it was sent and the template; the filters travel in the address, so a filtered list can be shared.
export default async function DocumentsPage({ params, searchParams }: PageProps<"/clients/[clientId]/documents">) {
  const clientId = parseId((await params).clientId);
  const filters = cardFilters(await searchParams);
  const filtered = !!(filters.status || filters.signer || filters.from || filters.to || filters.template !== "");
  const supabase = await createServerSupabase();
  const client = await getClient(clientId);
  const [cards, bulkRows, templateRows, demo] = await Promise.all([
    signingCards(supabase, clientId, client.timezone, filters, LIMIT),
    // Task 87: the latest sends to many
    supabase.from("signing_bulk_sends").select("id, title, selection_label, total, created_at, paused_at").eq("client_id", clientId).order("created_at", { ascending: false }).limit(5),
    supabase.from("signing_templates").select("id, name, archived_at").eq("client_id", clientId).order("name"),
    getDemoClient(clientId), // DS-10 (C551): a typed demo client sends nothing: no Send to many, and the reason in its place
  ]);
  const bulks = rows(bulkRows, "load the sends to many");
  const templates = rows(templateRows, "load the templates");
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
      <form aria-label="Filter documents" action={base} method="get" className="card grid grid-cols-1 items-end gap-3 p-4 sm:grid-cols-2 lg:grid-cols-[repeat(5,minmax(0,1fr))_auto]">
        <SelectField label="Status" id="status" defaultValue={filters.status}>
          {SIGNING_FILTERS.map(([value, words]) => (
            <option key={value} value={value}>{words}</option>
          ))}
        </SelectField>
        <TextField label="Signer's name or email" id="signer" type="search" maxLength={100} autoComplete="off" defaultValue={filters.signer} />
        <TextField label="Sent on or after" id="from" type="date" defaultValue={filters.from} />
        <TextField label="Sent on or before" id="to" type="date" defaultValue={filters.to} />
        <SelectField label="Template" id="template" defaultValue={String(filters.template)}>
          <option value="">Any, or none</option>
          <option value="none">Sent without a template</option>
          {templates.map((t) => (
            <option key={t.id} value={t.id}>{t.archived_at ? `${t.name} (archived)` : t.name}</option>
          ))}
        </SelectField>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="secondary">Apply</Button>
          {filtered && <AppLink href={base} className="text-sm">Clear filters</AppLink>}
        </div>
      </form>
      {cards.length === 0 ? (
        filtered ? (
          <EmptyState icon={SearchX} title="No documents match these filters">Change a filter, or clear them.</EmptyState>
        ) : (
          <EmptyState icon={FileSignature} title="No documents sent yet">Open a contact or a deal and choose Send for signature.</EmptyState>
        )
      ) : (
        <>
          <p className="meta" role="status">{`${formatCount(cards.length)} ${cards.length === 1 ? "document" : "documents"}${filtered ? " match" : ""}${cards.length === LIMIT ? `, the latest ${LIMIT}` : ""}.`}</p>
          <SigningCards clientId={clientId} cards={cards} timeZone={client.timezone} />
        </>
      )}
    </div>
  );
}
