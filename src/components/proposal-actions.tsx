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

// "Download PDF" is the browser's print, and the PDF is its "Save as PDF". The page has no margin, so the browser has nowhere to print its
// header and footer (which would show the URL, and so the token); the page wrapper pads the paper instead (print:p-[0.6in]).
export function ProposalActions() {
  return (
    <>
      <ViewBeacon />
      <style href="proposal-print" precedence="default">
        {"@page { size: letter; margin: 0 }"}
      </style>
      <button
        type="button"
        onClick={() => window.print()}
        className="inline-flex min-h-9 items-center justify-center rounded-md border border-border bg-card px-4 text-sm font-medium shadow-xs hover:bg-accent print:hidden"
      >
        Download PDF
      </button>
    </>
  );
}
