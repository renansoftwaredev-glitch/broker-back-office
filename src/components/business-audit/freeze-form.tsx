"use client";

import { Download, Lock } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { freezeAuditReport } from "@/lib/actions/business-audits";

// Review and freeze (Audit Task 13; spec §4.5): which assumption-based gains to show, whether to print the evidence page, then Freeze report.
// Each switch updates the preview below (the page builds it on the server from the address: ?show=key,key&evidence=1); Freeze sends the
// same choices, and the server builds, checks and freezes the report (the browser never sends a report).
export function FreezeForm({ clientId, auditId, gains, show, evidencePage, blocked }: {
  clientId: number;
  auditId: number;
  gains: { key: string; need: string }[];
  show: string[];
  evidencePage: boolean;
  blocked: boolean;
}) {
  const router = useRouter();
  const path = usePathname();
  const { formRef, busy, error, submit } = useSubmit();
  const [frozen, setFrozen] = useState(false);

  function choose(nextShow: string[], nextEvidence: boolean) {
    const params = new URLSearchParams();
    if (nextShow.length > 0) params.set("show", nextShow.join(","));
    if (nextEvidence) params.set("evidence", "1");
    router.replace(params.size > 0 ? `${path}?${params}` : path, { scroll: false });
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const done = await submit(() => freezeAuditReport({ clientId, auditId, showEstimates: Object.fromEntries(show.map((k) => [k, true])), includeEvidencePage: evidencePage }));
    if (done) {
      setFrozen(true);
      router.refresh();
    }
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex min-w-0 flex-col gap-3">
      {gains.length > 0 && (
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">Gains that rest on an assumption (shown only if you tick them, labelled Assumption)</legend>
          {gains.map((g) => (
            <label key={g.key} className="flex min-h-6 items-center gap-2 text-sm">
              <input type="checkbox" className="size-4" checked={show.includes(g.key)}
                onChange={(e) => choose(e.target.checked ? [...show, g.key] : show.filter((k) => k !== g.key), evidencePage)} />
              {`Show "${g.need}"`}
            </label>
          ))}
        </fieldset>
      )}
      <label className="flex min-h-6 items-center gap-2 text-sm">
        <input type="checkbox" className="size-4" checked={evidencePage} onChange={(e) => choose(show, e.target.checked)} />
        Include the evidence page (the gaps past the first 6, on a second page)
      </label>
      <FormError id="freeze-error" message={error} />
      <p role="status" className="text-sm text-success empty:hidden">{frozen ? "The report is frozen." : ""}</p>
      <div><Button type="submit" disabled={busy || blocked}><Lock aria-hidden="true" />Freeze report</Button></div>
    </form>
  );
}

/** "Download PDF": the browser's print, and its "Save as PDF" (the paper is AUDIT_PRINT_CSS: no page margin, so no URL header). */
export function PrintReportButton() {
  return (
    <Button type="button" variant="outline" onClick={() => window.print()}><Download aria-hidden="true" />Download PDF</Button>
  );
}
