import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import { ProposalLinkButtons } from "@/components/proposal-link";
import { proposalStatus, type ProposalSummary } from "@/lib/proposals/status";

// The deal's Proposal section (spec §3), for owners and admins of an ai-agency client: the status line, the editor, and the link buttons
// once a version has been sent.
export function ProposalSection({ clientId, opportunityId, timeZone, proposal }: { clientId: number; opportunityId: number; timeZone: string; proposal: (ProposalSummary & { id: number }) | null }) {
  const now = new Date(); // read when the page is rendered, which is on every request
  const sent = proposal !== null && proposal.versions.length > 0;
  const active = sent && proposal.link_revoked_at === null && proposal.link_expires_at !== null && Date.parse(proposal.link_expires_at) > now.getTime();
  return (
    <Section id="proposal" title="Proposal">
      <p className="text-sm">{proposalStatus(proposal, timeZone, now)}</p>
      <AppLink href={`/clients/${clientId}/opportunities/${opportunityId}/proposal`} className="w-fit text-sm">
        {proposal ? "Edit proposal" : "Create proposal"}
      </AppLink>
      {sent && <ProposalLinkButtons proposalId={proposal.id} active={active} />}
    </Section>
  );
}
