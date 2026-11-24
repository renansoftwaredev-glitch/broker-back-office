"use client";

import { type FormEvent, useId, useMemo, useRef, useState } from "react";
import { ScanChip, useScanStatuses } from "@/components/funding/scan-chip";
import { type VaultItem, VaultOpenDialog } from "@/components/funding/vault-open-dialog";
import { control, FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { markSubmissionSent } from "@/lib/actions/submissions";
import { coverNote, PACKAGE_WORDS, type PackageAnswer, type PackageDocument, submissionReason } from "@/lib/funding/submissions";

const masked = (last4: string) => (last4 ? `•••• ${last4}` : "••••");
const box = "size-4 shrink-0 accent-primary";
const used = "inline-flex min-h-6 items-center gap-2 text-sm";

export type PackageSubmission = { id: number; lender: string; product: string; channel: string };

// One packaged submission, by its channel (Funding Task 24, spec §5.5). Lender portal: each answer to type, with Copy, the vault numbers
// masked (Reveal opens one with a reason and a fresh code, logged "Submission to <lender>"), and each document its own logged download.
// Email: the answers the cover note gives (a vault number only as "see the secure copy", left out until ticked, with no Reveal), the
// documents, each its own download, and the cover note to copy into the person's own mailbox; nothing is attached or sent from here (spec
// §5.5). "Mark submitted" records exactly the documents and answers ticked as used; `onSent` says so in the row, which stays. F2-2b (I11):
// the documents list each signed application copy; `unsigned` names the 20%+ owners who have not signed (information only: no gate).
export function PackageDialog({
  submission: s,
  business,
  answers,
  documents,
  missing,
  unsigned = null,
  canOpen,
  onSent,
}: {
  submission: PackageSubmission;
  business: string;
  answers: PackageAnswer[];
  documents: PackageDocument[];
  missing: string[];
  unsigned?: string | null;
  canOpen: boolean;
  onSent?: (message: string) => void;
}) {
  const id = useId();
  const email = s.channel === "email";
  const { formRef, busy, error, submit } = useSubmit();
  const [docs, setDocs] = useState(() => new Set(documents.map((d) => d.id)));
  const scans = useScanStatuses(documents.map((d) => d.id)); // fix wave B: a grant document's malware check
  // fix round 1, M5: an email note gives no vault number, so those start unticked there
  const [keys, setKeys] = useState(() => new Set(answers.filter((a) => !email || a.kind !== "vault").map((a) => a.key)));
  const [copied, setCopied] = useState("");
  const [item, setItem] = useState<VaultItem | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const reasonText = submissionReason(s.lender);
  const note = useMemo(
    () =>
      coverNote({ lender: s.lender, business, product: s.product, answers: answers.filter((a) => keys.has(a.key)), documents: documents.filter((d) => docs.has(d.id)) }),
    [s.lender, s.product, business, answers, documents, keys, docs],
  );

  const toggle = <T,>(set: Set<T>, value: T, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(value);
    else next.delete(value);
    return next;
  };
  const show = (next: VaultItem) => (event: { currentTarget: HTMLElement }) => {
    opener.current = event.currentTarget;
    setItem(next);
  };
  const close = () => {
    setItem(null);
    opener.current?.focus();
  };
  async function copy(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(`Copied: ${label}.`);
    } catch {
      setCopied("Could not copy. Select the text and copy it.");
    }
  }
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const sent = await submit(() =>
      markSubmissionSent({ submission_id: s.id, document_ids: documents.filter((d) => docs.has(d.id)).map((d) => d.id), field_keys: answers.filter((a) => keys.has(a.key)).map((a) => a.key) }),
    );
    if (sent) onSent?.(PACKAGE_WORDS.marked);
  }

  const usedBox = (label: string, checked: boolean, change: (on: boolean) => void) => (
    <label className={used}>
      <input type="checkbox" checked={checked} onChange={(e) => change(e.currentTarget.checked)} aria-label={`${PACKAGE_WORDS.used}: ${label}`} className={box} />
      {PACKAGE_WORDS.used}
    </label>
  );

  return (
    <section aria-label={`Package for ${s.lender}`} className="flex flex-col gap-4 text-sm">
      {answers.length > 0 && (
        <div className="flex flex-col gap-2">
          <h5 className="font-medium">{email ? PACKAGE_WORDS.emailAnswers : PACKAGE_WORDS.answers}</h5>
          <ul className="flex flex-col gap-3">
            {answers.map((a) => (
              <li key={a.key} className="flex flex-col gap-1">
                <span className="font-medium">{a.label}</span>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="break-words">{a.kind === "text" ? a.text : masked(a.last4)}</span>
                  {a.kind === "text" && (
                    <Button type="button" variant="outline" size="sm" aria-label={`Copy ${a.label}`} onClick={() => void copy(a.label, a.text)}>
                      Copy
                    </Button>
                  )}
                  {a.kind === "vault" && canOpen && !email && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={`Reveal ${a.label}`}
                      onClick={show({ kind: "value", id: a.valueId, name: a.label, copy: true, defaultReason: "submission", reasonText })}
                    >
                      Reveal
                    </Button>
                  )}
                  {usedBox(a.label, keys.has(a.key), (on) => setKeys((k) => toggle(k, a.key, on)))}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <h5 className="font-medium">{email ? PACKAGE_WORDS.emailDocuments : PACKAGE_WORDS.documents}</h5>
        {documents.length === 0 ? (
          <p className="meta">{PACKAGE_WORDS.noDocuments}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {documents.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="min-w-0 [overflow-wrap:anywhere]">{`${d.label}: ${d.file_name}`}</span>
                <ScanChip scan={scans[d.id]} />
                {canOpen && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`Download ${d.file_name}`}
                    onClick={show({ kind: "document", id: d.id, name: d.file_name, defaultReason: "submission", reasonText })}
                  >
                    Download
                  </Button>
                )}
                {usedBox(d.file_name, docs.has(d.id), (on) => setDocs((set) => toggle(set, d.id, on)))}
              </li>
            ))}
          </ul>
        )}
        {missing.length > 0 && <p>{`${PACKAGE_WORDS.notOnFile}: ${missing.join(", ")}`}</p>}
        {unsigned && <p>{unsigned}</p>}
      </div>

      {email && (
        <div className="flex flex-col gap-2">
          <label htmlFor={`${id}-note`} className="font-medium">
            {PACKAGE_WORDS.coverNote}
          </label>
          <p id={`${id}-note-hint`} className="meta">
            {PACKAGE_WORDS.coverHint}
          </p>
          <textarea id={`${id}-note`} readOnly value={note} rows={12} aria-describedby={`${id}-note-hint`} className={`py-2 ${control}`} />
          <div>
            <Button type="button" variant="outline" onClick={() => void copy(PACKAGE_WORDS.coverNote, note)}>
              {PACKAGE_WORDS.copyNote}
            </Button>
          </div>
        </div>
      )}

      <p role="status" className="meta min-h-5">
        {copied}
      </p>
      <form ref={formRef} method="post" onSubmit={onSubmit} className="flex flex-col gap-2">
        <p className="meta">{PACKAGE_WORDS.markHint}</p>
        <FormError id={`${id}-error`} message={error} />
        <div>
          <Button type="submit" disabled={busy}>
            {PACKAGE_WORDS.markSubmitted}
          </Button>
        </div>
      </form>
      {item && <VaultOpenDialog key={`${item.kind}-${item.id}`} item={item} onClose={close} />}
    </section>
  );
}
