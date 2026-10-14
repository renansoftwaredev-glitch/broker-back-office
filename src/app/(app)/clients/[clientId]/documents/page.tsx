import { FileSignature, SearchX } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { SigningTable } from "@/components/signing-events";
import { SelectField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { getClient, param, parseId, signingRows } from "@/lib/data/load";
import { filterStatuses, SIGNING_FILTERS } from "@/lib/signing/state";
import { createServerSupabase } from "@/lib/supabase/server";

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
  const [client, list] = await Promise.all([getClient(clientId), signingRows(supabase, clientId, {}, statuses, LIMIT)]);
  const base = `/clients/${clientId}/documents`;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Documents"
        intro="Documents sent for signature and the templates they come from. Send one from a contact or a deal."
        // Task 85b
        actions={<AppLink href={`${base}/templates`} className="text-sm">Templates</AppLink>}
      />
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
