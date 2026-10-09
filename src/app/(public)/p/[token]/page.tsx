import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProposalActions } from "@/components/proposal-actions";
import { PROPOSAL_PRINT_CSS, ProposalView } from "@/components/proposal-view";
import { WhatIf } from "@/components/what-if";
import { readProposalView } from "@/lib/proposals/build";
import { isLinkToken } from "@/lib/proposals/token";
import { whatIfModel } from "@/lib/proposals/what-if";
import { createAnonSupabase } from "@/lib/supabase/anon";

export const metadata: Metadata = { title: "Proposal", robots: { index: false, follow: false } };

// The private link a prospect opens. Always the anon client (proposal_view refuses a signed-in caller), and rendering writes nothing:
// p_record is false here, and ProposalActions counts the open once the page has loaded in a browser. `rpc` is a POST, so the token never
// sits in a query string. Errors log their code only, never the token.
export default async function ProposalPage({ params }: PageProps<"/p/[token]">) {
  const { token } = await params;
  if (!isLinkToken(token)) notFound();
  const { data, error } = await createAnonSupabase().rpc("proposal_view", { p_token: token, p_record: false });
  if (error) {
    console.error("could not load a proposal", { code: error.code });
    throw new Error("Could not load the proposal.");
  }
  const view = readProposalView(data) ?? notFound();
  const model = whatIfModel(view.content);
  return (
    <main>
      {/* The paper (PG19), on this page only: no page margin, so a browser never prints its own header or footer, which would show the
          URL and so the token. The view pads every printed page itself and prints its own footer, with no page numbers. */}
      <style href="proposal-paper" precedence="default">
        {PROPOSAL_PRINT_CSS}
      </style>
      <ProposalView content={view.content} validUntil={view.valid_until} actions={<ProposalActions />} whatIf={model && <WhatIf model={model} />} />
    </main>
  );
}
