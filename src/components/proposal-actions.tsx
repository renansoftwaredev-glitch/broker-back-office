"use client";

import { useParams } from "next/navigation";
import { startTransition, useEffect } from "react";
import { recordProposalView } from "@/lib/actions/proposal-view";

// Counts the open once the page has loaded in a browser: rendering writes nothing, so a fetch without scripts (a link preview, a
// crawler) counts nothing. proposal_view ignores a repeat within 30 minutes, so a second run of the effect adds no visit.
function ViewBeacon() {
  const { token } = useParams<{ token: string }>();
  useEffect(() => {
    startTransition(() => {
      void recordProposalView(token);
    });
  }, [token]);
  return null;
}

// "Download PDF" is the browser's print, and the PDF is its "Save as PDF". The paper is proposalPrintCss (the page): its first page has no
// margin, so the browser has nowhere to print its own header and footer (which would show the URL, and so the token). The button sits on
// the dark cover.
export function ProposalActions() {
  return (
    <>
      <ViewBeacon />
      <button
        type="button"
        onClick={() => window.print()}
        className="inline-flex min-h-10 items-center justify-center rounded-md border border-(--cover-muted)/50 bg-transparent px-4 text-sm font-medium text-(--cover-foreground) hover:bg-(--cover-foreground)/10 print:hidden"
      >
        Download PDF
      </button>
    </>
  );
}
