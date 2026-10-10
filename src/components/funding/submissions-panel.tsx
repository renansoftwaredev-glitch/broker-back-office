"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { PackageDialog } from "@/components/funding/package-dialog";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { withdrawSubmission } from "@/lib/actions/submissions";
import { channelWords, PACKAGE_WORDS, type PackageAnswer, type PackageDocument, statusWords, WITHDRAWABLE } from "@/lib/funding/submissions";

export type SubmissionRow = {
  id: number;
  lender: string;
  product: string;
  channel: string;
  status: string;
  packaged: string; // when, in the client's time zone
  sent: string | null;
  pack: { documents: PackageDocument[]; missing: string[] } | null; // a packaged submission's package
};

// The deal's send log (Funding Task 24, spec §5.4): each submission's lender, product, status and channel in words, with when it was
// packaged and sent. A packaged one opens its package; one whose status allows it can be withdrawn (FR46: final, kept on record).
export function SubmissionsPanel({ business, answers, canOpen, rows }: { business: string; answers: PackageAnswer[]; canOpen: boolean; rows: SubmissionRow[] }) {
  return (
    <div className="flex flex-col gap-3">
      <h3 className="font-medium">{PACKAGE_WORDS.heading}</h3>
      {rows.length === 0 ? (
        <p className="meta">{PACKAGE_WORDS.empty}</p>
      ) : (
        <ul aria-label={PACKAGE_WORDS.heading} className="flex flex-col gap-3">
          {rows.map((row) => (
            <SubmissionItem key={row.id} row={row} business={business} answers={answers} canOpen={canOpen} />
          ))}
        </ul>
      )}
    </div>
  );
}

function SubmissionItem({ row, business, answers, canOpen }: { row: SubmissionRow; business: string; answers: PackageAnswer[]; canOpen: boolean }) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const statusRef = useRef<HTMLParagraphElement>(null);
  // the line stays while the row's package or form goes away with the refresh, so focus moves to it
  const done = (text: string) => {
    setMessage(text);
    statusRef.current?.focus();
    router.refresh();
  };
  const line = [statusWords(row.status), channelWords(row.channel), `Package made ${row.packaged}`, ...(row.sent ? [`Sent ${row.sent}`] : [])].join(" · ");
  return (
    <li className="flex flex-col gap-2 rounded-md border p-3 text-sm">
      <h4 className="font-medium break-words">{`${row.lender}: ${row.product}`}</h4>
      <p>{line}</p>
      {row.status === "packaged" && row.pack && (
        <Collapsible flat title={PACKAGE_WORDS.open}>
          <PackageDialog
            submission={{ id: row.id, lender: row.lender, product: row.product, channel: row.channel }}
            business={business}
            answers={answers}
            documents={row.pack.documents}
            missing={row.pack.missing}
            canOpen={canOpen}
            onSent={done}
          />
        </Collapsible>
      )}
      {WITHDRAWABLE.includes(row.status) && (
        <Collapsible flat title={PACKAGE_WORDS.withdraw}>
          <WithdrawForm id={row.id} lender={row.lender} onDone={() => done(PACKAGE_WORDS.withdrawn)} />
        </Collapsible>
      )}
      <p ref={statusRef} role="status" tabIndex={-1} className="min-h-5">
        {message}
      </p>
    </li>
  );
}

function WithdrawForm({ id, lender, onDone }: { id: number; lender: string; onDone: () => void }) {
  const { busy, error, submit } = useSubmit();
  const close = useCloseCollapsible();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!(await submit(() => withdrawSubmission({ submission_id: id })))) return;
    close();
    onDone();
  }
  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-2">
      <p>{PACKAGE_WORDS.withdrawHint}</p>
      <FormError id={`withdraw-${id}-error`} message={error} />
      <div>
        <Button type="submit" variant="outline" disabled={busy} aria-label={`${PACKAGE_WORDS.withdrawButton}: ${lender}`}>
          {PACKAGE_WORDS.withdrawButton}
        </Button>
      </div>
    </form>
  );
}
