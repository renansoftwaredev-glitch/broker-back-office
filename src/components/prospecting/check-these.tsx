"use client";

import { Flag } from "lucide-react";
import { useRef, useState } from "react";
import { SkipDialog } from "@/components/prospecting/skip-dialog";
import { control, FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { decideLead } from "@/lib/actions/outreach";

// Check these (Task R6a-7; Screen decision 11; the mock leads.html): leads the pre-screen flagged as possible lead-generation or directory
// sites. A person keeps one (its light check then runs), keeps it with the licence they checked ("I checked the licence, keep": a licence fact
// sourced to them, with the board and number they typed), or skips it with a reason. Nothing else changes the lead's evidence.
export type CheckLead = { id: number; name: string; meta: string; why: string | null };
const OFFLINE = "Could not reach the server. Check your connection and try again.";

export function CheckThese({ clientId, leads }: { clientId: number; leads: CheckLead[] }) {
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [licence, setLicence] = useState<number | null>(null);
  const [board, setBoard] = useState("");
  const [number, setNumber] = useState("");
  const [skipping, setSkipping] = useState<{ id: number; name: string } | null>(null);
  const skipDialog = useRef<HTMLDialogElement>(null);

  async function keep(lead: CheckLead, withLicence: boolean) {
    setBusy(true);
    setError(null);
    setStatus("");
    try {
      const result = await decideLead({ clientId, leadId: lead.id, decision: "keep", ...(withLicence && { licenceBoard: board, licenceNumber: number }) });
      if (!result.ok) setError(Object.values(result.fieldErrors ?? {})[0] ?? result.error);
      else {
        setStatus(`${lead.name} kept.`);
        setLicence(null);
        setBoard("");
        setNumber("");
      }
    } catch {
      setError(OFFLINE);
    }
    setBusy(false);
  }

  return (
    <section aria-labelledby="check-title" className="flex flex-col gap-3">
      <div>
        <h2 id="check-title" className="section-title">Check these</h2>
        <p className="meta max-w-prose">The pre-screen flagged these sites as possible lead-generation or directory pages. A person decides. A run can&apos;t start while its first batch has any here.</p>
      </div>
      <p role="status" className="text-sm font-medium">{status}</p>
      <FormError id="check-error" message={error} />
      {leads.length === 0 ? (
        <p className="card p-5 text-sm text-muted-foreground">Nothing to check.</p>
      ) : (
        <ul aria-label="Check these" className="flex flex-col gap-3">
          {leads.map((l) => (
            <li key={l.id}>
              <article aria-labelledby={`check-${l.id}`} className="card flex min-w-0 flex-col gap-2 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <h3 id={`check-${l.id}`} className="font-semibold [overflow-wrap:anywhere]">{l.name}</h3>
                    <p className="meta">{l.meta}</p>
                  </div>
                  <Chip tone="warning"><Flag aria-hidden="true" />Flagged site</Chip>
                </div>
                {l.why && <p className="text-sm">{l.why}.</p>}
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" disabled={busy} onClick={() => keep(l, false)}>Keep</Button>
                  <Button type="button" variant="outline" size="sm" aria-expanded={licence === l.id} aria-controls={`licence-${l.id}`}
                    onClick={() => setLicence(licence === l.id ? null : l.id)}>
                    I checked the licence
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => { setSkipping({ id: l.id, name: l.name }); skipDialog.current?.showModal(); }}>Skip</Button>
                </div>
                {licence === l.id && (
                  <form id={`licence-${l.id}`} className="flex flex-wrap items-end gap-2 border-t pt-3" onSubmit={(e) => { e.preventDefault(); void keep(l, true); }}>
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <label htmlFor={`board-${l.id}`} className="text-sm font-medium">Licence board</label>
                      <input id={`board-${l.id}`} value={board} maxLength={100} required onChange={(e) => setBoard(e.target.value)} className={`h-9 ${control}`} />
                    </div>
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <label htmlFor={`number-${l.id}`} className="text-sm font-medium">Licence number</label>
                      <input id={`number-${l.id}`} value={number} maxLength={40} required pattern="[A-Za-z0-9-]+" onChange={(e) => setNumber(e.target.value)} className={`h-9 ${control}`} />
                    </div>
                    <Button type="submit" size="sm" disabled={busy}>I checked the licence, keep</Button>
                  </form>
                )}
              </article>
            </li>
          ))}
        </ul>
      )}
      <SkipDialog dialog={skipDialog} clientId={clientId} lead={skipping} onSkipped={(name) => { setStatus(`${name} skipped.`); setSkipping(null); }} />
    </section>
  );
}
