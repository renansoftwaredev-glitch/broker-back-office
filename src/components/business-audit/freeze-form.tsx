"use client";

import { Download, Lock } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { freezeAuditReport } from "@/lib/actions/business-audits";

// Review and freeze (Audit Task 13; spec §4.5): which assumption-based gains to show, whether to print the evidence page, then Freeze report.
// Each switch updates the preview below (the page builds it on the server from the address: ?show=key,key&evidence=1&hours=1); Freeze sends
// the same choices, and the server builds, checks and freezes the report (the browser never sends a report). Task AR-4b (AI readiness spec
// §5 item 4, PG5b): with a finished owner interview (`readiness`), the switch Show hours and money back (Assumption) for page 2, off unless
// the reviewer turns it on.
export function FreezeForm({ clientId, auditId, gains, show, evidencePage, readiness, hours, blocked }: {
  clientId: number;
  auditId: number;
  gains: { key: string; need: string }[];
  show: string[];
  evidencePage: boolean;
  readiness: boolean;
  hours: boolean;
  blocked: boolean;
}) {
  const router = useRouter();
  const path = usePathname();
  const { formRef, busy, error, submit } = useSubmit();
  const [frozen, setFrozen] = useState(false);
  // the boxes answer at once; the preview follows when the page has read the new address
  const [picked, setPicked] = useState(show);
  const [evidence, setEvidence] = useState(evidencePage);
  const [figures, setFigures] = useState(hours);

  function choose(nextShow: string[], nextEvidence: boolean, nextFigures: boolean) {
    setPicked(nextShow);
    setEvidence(nextEvidence);
    setFigures(nextFigures);
    const params = new URLSearchParams();
    if (nextShow.length > 0) params.set("show", nextShow.join(","));
    if (nextEvidence) params.set("evidence", "1");
    if (nextFigures) params.set("hours", "1");
    router.replace(params.size > 0 ? `${path}?${params}` : path, { scroll: false });
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const done = await submit(() => freezeAuditReport({
      clientId, auditId, showEstimates: Object.fromEntries(picked.map((k) => [k, true])), includeEvidencePage: evidence, showReadinessFigures: readiness && figures,
    }));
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
              <input type="checkbox" className="size-4" checked={picked.includes(g.key)}
                onChange={(e) => choose(e.target.checked ? [...picked, g.key] : picked.filter((k) => k !== g.key), evidence, figures)} />
              {`Show "${g.need}"`}
            </label>
          ))}
        </fieldset>
      )}
      {readiness && (
        <fieldset className="flex min-w-0 flex-col gap-1">
          <legend className="mb-1 text-sm font-medium">Page 2: Your time-back plan</legend>
          <label className="flex min-h-6 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={figures} aria-describedby="freeze-hours-hint" onChange={(e) => choose(picked, evidence, e.target.checked)} />
            Show hours and money back (Assumption)
          </label>
          <p id="freeze-hours-hint" className="pl-6 text-[0.8125rem] text-muted-foreground">Off unless you turn it on. Off, page 2 shows no hours and no money.</p>
        </fieldset>
      )}
      <label className="flex min-h-6 items-center gap-2 text-sm">
        <input type="checkbox" className="size-4" checked={evidence} onChange={(e) => choose(picked, e.target.checked, figures)} />
        Include the evidence page (the gaps past the first 6, on a page of its own after the report)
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
