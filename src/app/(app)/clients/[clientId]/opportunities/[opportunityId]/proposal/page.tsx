import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { Collapsible } from "@/components/collapsible";
import { ProposalEditor } from "@/components/proposal-editor";
import { ProposalView } from "@/components/proposal-view";
import { loadAuditForProposal } from "@/lib/business-audit/for-proposal";
import { stripeConfigured } from "@/lib/connectors/stripe/client";
import { canManageBilling, getClient, getMemberRoles, one, parseId, row } from "@/lib/data/load";
import { dayIn } from "@/lib/format";
import { readProposalView } from "@/lib/proposals/build";
import { CATALOG } from "@/lib/proposals/catalog";
import { draftSchema, prefillDraft } from "@/lib/proposals/draft";
import { loadOffer, loadRoiPacks } from "@/lib/proposals/load";
import { versionDays } from "@/lib/proposals/status";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

export const metadata = { title: "Proposal" };

// The proposal editor of an ai-agency deal (spec §3): the form, a live preview built by the same code as a send, the send screen, and
// every version sent. Owners and admins only; the database enforces the same rule.
export default async function ProposalEditorPage({ params }: PageProps<"/clients/[clientId]/opportunities/[opportunityId]/proposal">) {
  const route = await params;
  const clientId = parseId(route.clientId);
  const id = parseId(route.opportunityId);
  const [client, roles] = await Promise.all([getClient(clientId), getMemberRoles()]);
  if (client.pack_key !== "ai-agency" || !canManageBilling(roles, client.agency_id)) notFound();

  const supabase = await createServerSupabase();
  const mine = { client_id: clientId };
  const [dealResult, proposalResult, agencyResult, packs, offer] = await Promise.all([
    supabase.from("opportunities").select("name, custom, companies(name), contacts(first_name, last_name)").match({ ...mine, id }).maybeSingle(),
    supabase.from("proposals").select("id, draft, proposal_versions(version, sent_at, valid_until, content)").match({ ...mine, opportunity_id: id }).maybeSingle(),
    supabase.from("agencies").select("name, alert_client_id").eq("id", client.agency_id).maybeSingle(),
    loadRoiPacks(supabase),
    loadOffer(supabase, client.agency_id),
  ]);
  const deal = row(dealResult, "load the opportunity") ?? notFound();
  const proposal = row(proposalResult, "load the proposal");
  const agency = row(agencyResult, "load the agency");
  const agencyName = agency?.name ?? "";

  // The client's own day, so the preview's live-by date and valid-until match what a send would freeze.
  const today = localDate(new Date(), client.timezone);
  const stored = proposal ? draftSchema.safeParse(proposal.draft) : null;
  const contact = one(deal.contacts);
  const custom = deal.custom !== null && typeof deal.custom === "object" && !Array.isArray(deal.custom) ? deal.custom : {};
  // Prefill reads the deal and never writes back to it.
  const initial = stored?.success
    ? stored.data
    : prefillDraft({ business: one(deal.companies)?.name ?? "", person: [contact?.first_name, contact?.last_name].filter(Boolean).join(" "), custom }, packs);
  const versions = [...(proposal?.proposal_versions ?? [])].sort((a, b) => b.version - a.version);
  // Audit Task 14: the newest reviewed audit of this deal's business (for "Use audit findings") and the one the saved draft uses, read with
  // the member's own session; only an audit of this deal's company or of the deal itself
  const usedId = stored?.success ? stored.data.audit?.id : undefined;
  const latest = await loadAuditForProposal(supabase, clientId, id, CATALOG);
  const used = usedId === undefined ? null : usedId === latest?.id ? latest : await loadAuditForProposal(supabase, clientId, id, CATALOG, usedId);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader back={{ href: `/clients/${clientId}/opportunities/${id}`, label: deal.name }} title={`Proposal: ${deal.name}`} />

      <ProposalEditor
        clientId={clientId}
        opportunityId={id}
        proposalId={proposal?.id ?? null}
        initial={initial}
        storedInvalid={stored !== null && !stored.success}
        packs={packs}
        offer={offer}
        agencyName={agencyName}
        today={today}
        cardPayments={stripeConfigured() && agency?.alert_client_id === clientId} // review M5: the agency's own client only
        audit={used}
        latestAudit={latest && { audit: latest, reviewed: dayIn(latest.reviewed_at, client.timezone) }}
      />

      <section aria-labelledby="sent-versions-heading" className="flex flex-col gap-3">
        <h2 id="sent-versions-heading" className="section-title">Sent versions</h2>
        {versions.length === 0 && <p className="text-sm">None sent yet.</p>}
        {versions.map((v) => {
          const { sent, until } = versionDays(v, client.timezone);
          const view = readProposalView(v);
          return (
            <Collapsible key={v.version} title={`Version ${v.version}, sent ${sent}, valid until ${until}`}>
              {view ? (
                <div className="light rounded-lg border bg-background text-foreground">
                  {/* Under the "Sent versions" h2, so each version's title is an h3. */}
                  <ProposalView content={view.content} validUntil={view.valid_until} embedded={`v${v.version}-`} titleLevel={3} />
                </div>
              ) : (
                <p className="text-sm">This version could not be read.</p>
              )}
            </Collapsible>
          );
        })}
      </section>
    </div>
  );
}
