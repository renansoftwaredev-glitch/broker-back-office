"use client";

import { CircleCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { FormError, TextAreaField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { decideApproval } from "@/lib/actions/approvals";

// The Approvals page's list (engine Task 32): each message a workflow waits on, with who it is for, the workflow, the review it answers
// (a review run: its date and rating, never the reviewer's name), when it must be decided by, and its drafts in editable boxes. "Approve and
// send" sends the text as it reads in the box (one click after an edit); "Reject" ends the run and sends nothing. The message about the
// last decision lives in the list, so it outlives the card it was about (and the list itself, when it was the last one).

export type Approval = {
  key: string;
  enrollmentId: number;
  nodeId: string;
  contact: { name: string; href: string } | null;
  workflow: string;
  review: { line: string; comment: string | null; gone: boolean } | null;
  since: string; // the wait's own time (ISO), which the decision names (review I1)
  waitingSince: string | null; // in words
  decideBy: string;
  drafts: { name: string; text: string }[];
};

export function ApprovalList({ approvals }: { approvals: Approval[] }) {
  const [status, setStatus] = useState("");
  return (
    <section aria-labelledby="approvals-title" className="flex flex-col gap-4">
      <h2 id="approvals-title" className="sr-only">Messages waiting</h2>
      <p role="status" className="min-h-5 text-sm">{status}</p>
      {approvals.length === 0 ? (
        <EmptyState icon={CircleCheck} title="Nothing waiting for approval">
          When a workflow has an approval step, the message waits here for you before it is sent.
        </EmptyState>
      ) : (
        approvals.map((approval) => <ApprovalCard key={approval.key} approval={approval} onDone={setStatus} />)
      )}
    </section>
  );
}

function ApprovalCard({ approval, onDone }: { approval: Approval; onDone: (status: string) => void }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const id = `approval-${approval.enrollmentId}`;
  const who = approval.contact?.name ?? "this review";

  async function decide(approve: boolean, form: HTMLFormElement) {
    onDone("");
    const values = new FormData(form);
    // every draft as it reads on screen, so the text approved is exactly the one the person saw (review I1)
    const edits = Object.fromEntries(approval.drafts.map((draft) => [draft.name, String(values.get(`draft-${draft.name}`) ?? "")]));
    const input = { enrollment_id: approval.enrollmentId, node_id: approval.nodeId, since: approval.since, approve, edits: approve ? edits : {} };
    if (!(await submit(() => decideApproval(input)))) return;
    onDone(approve ? `Approved: the message for ${who} goes out within a minute.` : `Rejected: nothing will be sent to ${who}.`);
    router.refresh();
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void decide(true, event.currentTarget);
  }

  return (
    <article aria-labelledby={`${id}-title`} className="card flex max-w-3xl flex-col gap-3 p-5">
      <div className="flex flex-col gap-1">
        <h3 id={`${id}-title`} className="section-title">
          {approval.contact ? (
            <>
              Message for <AppLink href={approval.contact.href}>{approval.contact.name}</AppLink>
            </>
          ) : (
            "Reply to a review"
          )}
        </h3>
        <p className="meta">
          Workflow: {approval.workflow}
          {approval.waitingSince ? ` · Waiting since ${approval.waitingSince}` : ""} · Decide by {approval.decideBy}, or nothing is sent
        </p>
      </div>
      {approval.review && (
        <div className="max-w-prose border-l-2 pl-3">
          <p className="font-medium">{approval.review.line}</p>
          {approval.review.gone ? (
            <p className="meta">This review is no longer kept (reviews are kept 30 days), so nothing will be posted.</p>
          ) : approval.review.comment ? (
            <p className="break-words whitespace-pre-line">{approval.review.comment}</p>
          ) : (
            <p className="meta">No words, a rating only.</p>
          )}
        </div>
      )}
      <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
        {approval.drafts.length === 0 && <p className="meta">This step has no draft to edit. Approving lets the workflow go on.</p>}
        {approval.drafts.map((draft) => (
          <TextAreaField
            key={draft.name}
            id={`${id}-${draft.name}`}
            name={`draft-${draft.name}`}
            label={approval.drafts.length === 1 ? `Message for ${who}` : `Message for ${who}: ${draft.name.replaceAll("_", " ")}`}
            defaultValue={draft.text}
            maxLength={1_600}
            rows={5}
            error={fieldErrors[`edits.${draft.name}`] ?? null}
            hint="Edit it if you like. What the box says is what is sent."
          />
        ))}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Approve and send"}</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={(event) => void decide(false, event.currentTarget.form!)}>
            Reject
          </Button>
        </div>
        <FormError id={`${id}-error`} message={error} />
      </form>
    </article>
  );
}
