"use client";

import { ChevronDown, ChevronUp, CircleAlert, CircleCheck, Hourglass, PencilLine } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { EmailView } from "@/components/prospecting/email-view";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { approveFirstEmails } from "@/lib/actions/prospecting";
import { APPROVE_MAX, approvableShown, approveAllOf } from "@/lib/outreach/lead-words";
import { type CheckState, STALE_WORDS, STATE_WORDS } from "@/lib/outreach/review-rules";
import type { EmailCheck } from "@/lib/outreach/screens";

// To review (Task R6b-4; Screen decisions 2 and 4; the mock to-review.html): follow-ups, flagged drafts and drafts a person edited, each
// drawn closed. "Read email" opens one; "Show every email in full (up to 20)" opens the first 20; Approve exists only on an opened email that
// passed both checks, and "Approve all shown" approves only the opened ones, after a question that names them. "Edit" opens the structured
// editor. A state is words and a shape, never colour alone.
export type ReviewItem = { checkId: number; name: string; kind: string; to: string | null; state: CheckState; email: EmailCheck };
const SHOW_MAX = 20;
const OFFLINE = "Could not reach the server. Check your connection and try again.";
const ICONS = { passed: CircleCheck, rules: CircleAlert, unsupported: CircleAlert, pending: Hourglass } as const;
const TONES = { passed: "success", rules: "danger", unsupported: "danger", pending: "warning" } as const;

export function ReviewList({ clientId, items, total, editHref, sends }: { clientId: number; items: ReviewItem[]; total: number; editHref: string; sends: string }) {
  const [opened, setOpened] = useState<number[]>([]);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const confirm = useRef<HTMLDialogElement>(null);
  const asLeads = items.map((i) => ({ ...i, id: i.checkId, email1: i.email }));
  const open = opened.filter((id) => items.some((i) => i.checkId === id));
  const shown = approvableShown(asLeads, open); // Screen decision 4: only opened emails that passed
  const all = approveAllOf(shown); // merge gate (EN469, N2): Approve all shown takes 20; each card keeps its own Approve

  async function approve(ids: number[], what: string) {
    setBusy(true);
    setError(null);
    setStatus("");
    try {
      const result = await approveFirstEmails({ clientId, checkIds: ids });
      if (!result.ok) setError(result.error);
      else {
        setStatus(what);
        if (result.data.refused.length) setError(result.data.refused.map((r) => r.error).join(" "));
      }
    } catch {
      setError(OFFLINE);
    }
    setBusy(false);
  }

  return (
    <section aria-labelledby="review-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="review-title" className="section-title">To review: {total}</h2>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={items.length === 0} onClick={() => setOpened(items.slice(0, SHOW_MAX).map((i) => i.checkId))}>
            Show every email in full (up to {SHOW_MAX})
          </Button>
          <Button type="button" size="sm" disabled={busy || all.length === 0} onClick={() => confirm.current?.showModal()}>Approve all shown ({all.length})</Button>
        </div>
      </div>
      {/* fix round 1 (EN467, B1, B15): past the limit, how many wait in all; Approve all shown takes 20 at a time */}
      {total > items.length && <p className="meta">Showing the oldest {items.length} of {total}. Approve or skip some to see the rest.</p>}
      {shown.length > APPROVE_MAX && <p className="meta">Approve all shown takes {APPROVE_MAX} at a time: the first {APPROVE_MAX} you opened.</p>}
      <p role="status" className="text-sm font-medium">{status}</p>
      <FormError id="review-error" message={error} />
      {items.length === 0 ? (
        <div className="card flex flex-col items-start gap-2 p-5">
          <h3 className="font-semibold">Nothing to review</h3>
          <p className="text-sm text-muted-foreground">Every draft is approved or with its lead. First emails that pass both checks wait in Leads, Ready to approve.</p>
        </div>
      ) : (
        <ul aria-label="Drafts to review" className="flex flex-col gap-3">
          {items.map((item) => {
            const isOpen = open.includes(item.checkId);
            const Icon = ICONS[item.state];
            return (
              <li key={item.checkId}>
                <article aria-labelledby={`draft-${item.checkId}`} className="card flex min-w-0 flex-col gap-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <h3 id={`draft-${item.checkId}`} className="font-semibold [overflow-wrap:anywhere]">{item.name}</h3>
                      <p className="meta">{item.kind}</p>
                    </div>
                    <Chip tone={TONES[item.state]}><Icon aria-hidden="true" />{STATE_WORDS[item.state]}</Chip>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" variant="outline" size="sm" aria-expanded={isOpen} aria-controls={`email-${item.checkId}`}
                      onClick={() => setOpened((o) => (o.includes(item.checkId) ? o.filter((x) => x !== item.checkId) : [...o, item.checkId]))}>
                      {isOpen ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
                      {isOpen ? "Hide email" : "Read email"}
                    </Button>
                    {shown.some((x) => x.checkId === item.checkId) && (
                      <Button type="button" size="sm" disabled={busy} onClick={() => approve([item.checkId], `${item.name}: approved.`)}>Approve</Button>
                    )}
                    <Link href={`${editHref}/${item.checkId}`} aria-label={`Edit the email to ${item.name}`} className="inline-flex items-center gap-1 text-sm underline underline-offset-4">
                      <PencilLine aria-hidden="true" className="size-4" />Edit
                    </Link>
                  </div>
                  {item.email.stale && <p className="text-sm font-medium">{STALE_WORDS}</p>}
                  {isOpen && (
                    <div id={`email-${item.checkId}`} className="border-t pt-3">
                      <EmailView email={item.email} to={item.to} sends={sends} />
                    </div>
                  )}
                </article>
              </li>
            );
          })}
        </ul>
      )}
      <dialog ref={confirm} aria-labelledby="approve-review-title"
        className="m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]">
        <h2 id="approve-review-title" className="section-title">Approve {all.length === 1 ? "1 email" : `${all.length} emails`}?</h2>
        <p className="mt-2 text-sm">Each one is shown in full on the page. Nothing else is approved. Every one still passes the caps, the send window and the stop list when it goes.</p>
        <ul className="mt-3 list-disc pl-5 text-sm">{all.map((i) => <li key={i.checkId}>{i.name}</li>)}</ul>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => confirm.current?.close()}>Cancel</Button>
          <Button type="button" disabled={busy} onClick={async () => {
            const ids = all.map((i) => i.checkId);
            confirm.current?.close();
            await approve(ids, ids.length === 1 ? "1 email approved." : `${ids.length} emails approved.`);
          }}>
            Approve {all.length}
          </Button>
        </div>
      </dialog>
    </section>
  );
}
