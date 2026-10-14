"use client";

import { useParams } from "next/navigation";
import { startTransition, useEffect } from "react";
import { recordInvoiceView } from "@/app/(public)/i/[token]/actions";

// The customer's invoice page (engine Task 34a): the open is recorded once the page has loaded in a browser (rendering writes nothing),
// and "Print or save as PDF" is the browser's own print, whose "Save as PDF" makes the file. The page has no print margin, so the
// browser prints no header or footer with the address (and so the link's token) in it.
export function InvoicePageActions() {
  const { token } = useParams<{ token: string }>();
  useEffect(() => {
    startTransition(() => {
      void recordInvoiceView(token);
    });
  }, [token]);
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="inline-flex min-h-10 items-center justify-center rounded-md border border-input bg-card px-4 text-sm font-medium hover:bg-muted print:hidden"
    >
      Print or save as PDF
    </button>
  );
}
