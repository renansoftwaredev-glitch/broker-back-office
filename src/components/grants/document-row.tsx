"use client";

import { useEffect, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { FocusedError } from "@/components/focused-error";
import { VaultOpenDialog } from "@/components/funding/vault-open-dialog";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { retryExtraction, revokeConsent } from "@/lib/actions/grant-documents";
import type { DocumentView } from "@/lib/grants/documents";
import { ConsentForm } from "./consent-form";
import { ReadUnscannedButton } from "./read-unscanned-button";

// One linked document of the Documents tab (spec §9.3, ruling T11-i): its file, kind and day, what its malware check found ("Not scanned
// for malware" until a scanner is connected), where its reading stands in words, and what may be done: Read it anyway, Try again, the
// review link to its facts in Evidence, and Open (the vault's dialog, which warns first). After Read it anyway or Try again the row itself
// takes the focus: the button pressed goes once the page is read again (T11-k).
// A document just linked from "Use an existing document" takes the focus: its row now, or when it mounts (the form it came from can go
// with the refresh, when it was the last one to offer).
let pendingFocus: number | null = null;
export function focusDocument(id: number) {
  const row = document.getElementById(`document-${id}`);
  if (row) row.focus();
  else pendingFocus = id;
}

// Task 39 (ruling T39-g): reviewer comments and past applications also show the client's signed permission in words with Revoke permission,
// or one line that opens the form to record it (`documents`: the customer's documents a signed form can be; `applications`: its applications).
export function DocumentRow({ doc, workspaceId, evidenceHref, documents = [], applications = [] }: {
  doc: DocumentView;
  workspaceId: number;
  evidenceHref: string;
  documents?: readonly { id: number; label: string }[];
  applications?: readonly { id: number; label: string }[];
}) {
  const self = useRef<HTMLLIElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [opening, setOpening] = useState(false);
  const { busy, error, submit } = useSubmit();
  const focusRow = () => self.current?.focus();
  useEffect(() => {
    if (pendingFocus !== doc.id) return;
    pendingFocus = null;
    self.current?.focus();
  }, [doc.id]);

  async function retry() {
    if ((await submit(() => retryExtraction({ workspace_id: workspaceId, document_id: doc.id }))) !== null) focusRow();
  }
  async function revoke(consentId: number) {
    if ((await submit(() => revokeConsent({ workspace_id: workspaceId, consent_id: consentId }))) !== null) focusRow();
  }
  const recorded = doc.consent?.recorded;

  return (
    <li ref={self} id={`document-${doc.id}`} tabIndex={-1} aria-labelledby={`document-${doc.id}-name`} className="flex min-w-0 scroll-mt-24 flex-col gap-2 border-b py-4 first:pt-0 last:border-b-0 last:pb-0">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id={`document-${doc.id}-name`} className="min-w-0 font-medium [overflow-wrap:anywhere]">
          {doc.name}
        </h3>
        <p className="text-sm text-muted-foreground">
          {doc.kind} · {doc.added}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone={doc.status.tone}>{doc.status.words}</Chip>
        {doc.scan && <Chip tone={doc.scan.tone}>{doc.scan.words}</Chip>}
      </div>
      {doc.detail && <p className="max-w-[65ch] text-sm text-muted-foreground">{doc.detail}</p>}
      <FocusedError id={`document-${doc.id}-error`} message={error} />
      {(doc.actions.length > 0 || doc.canOpen) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-0.5">
          {doc.actions.includes("read_anyway") && <ReadUnscannedButton workspaceId={workspaceId} documentId={doc.id} name={doc.name} onDone={focusRow} />}
          {doc.actions.includes("retry") && (
            <Button type="button" size="sm" variant="outline" focusableWhenDisabled disabled={busy} onClick={() => void retry()} aria-label={`${busy ? "Queuing…" : "Try again"}: ${doc.name}`}>
              {busy ? "Queuing…" : "Try again"}
            </Button>
          )}
          {doc.actions.includes("review") && (
            <AppLink href={`${evidenceHref}?document=${doc.vaultDocumentId}`} className="text-sm" aria-label={`Review facts: ${doc.name}`}>
              Review facts
            </AppLink>
          )}
          {doc.canOpen && (
            <Button ref={opener} type="button" size="sm" variant="ghost" onClick={() => setOpening(true)} aria-label={`Open ${doc.name}`}>
              Open
            </Button>
          )}
        </div>
      )}
      {recorded && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="max-w-[65ch] text-sm">{recorded.words}</p>
          {doc.actions.includes("revoke_consent") && (
            <Button type="button" size="sm" variant="ghost" focusableWhenDisabled disabled={busy} onClick={() => void revoke(recorded.id)} aria-label={`Revoke permission: ${doc.name}`}>
              Revoke permission
            </Button>
          )}
        </div>
      )}
      {doc.consent && doc.actions.includes("record_consent") && (
        <Collapsible title="Record the client's signed permission" flat>
          <ConsentForm workspaceId={workspaceId} documentId={doc.id} kind={doc.consent.kind} name={doc.name} documents={documents.filter((d) => d.id !== doc.id)}
            applications={applications} onDone={focusRow} />
        </Collapsible>
      )}
      {opening && <VaultOpenDialog item={{ kind: "document", id: doc.vaultDocumentId, name: doc.name }} onClose={() => {
            setOpening(false);
            opener.current?.focus(); // as the vault panel does: back to the button that opened it
          }} />}
    </li>
  );
}
