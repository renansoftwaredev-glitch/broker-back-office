"use client";

import { type FormEvent, useId, useState } from "react";
import { FocusedError } from "@/components/focused-error";
import { SelectField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { linkVaultDocument } from "@/lib/actions/grant-documents";
import type { LinkableDocument } from "@/lib/grants/data";
import { DOC_KIND_LABELS, GRANT_DOC_KINDS, type GrantDocKind } from "@/lib/grants/documents";
import { focusDocument } from "./document-row";

// "Use an existing document" (spec §9.3, ruling T11-h): a vault document of this company only (linkableDocuments, which the database's own
// rule agrees with), and the kind it is. Use as grant evidence links it, which queues its reading; it then leaves this list and joins the
// documents above, and its row takes the focus. The button keeps the focus while busy (T11-k); a refusal takes the focus.
export function LinkDocumentForm({ workspaceId, documents }: { workspaceId: number; documents: LinkableDocument[] }) {
  const uid = useId();
  const ids = { document: `${uid}document`, kind: `${uid}kind` };
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setStatus("");
    const linked = await submit(() =>
      linkVaultDocument({ workspace_id: workspaceId, vault_document_id: Number(form.get(ids.document) ?? 0), kind: String(form.get(ids.kind) ?? "") as GrantDocKind }),
    );
    if (linked === null) return;
    formRef.current?.reset();
    setStatus("Linked. It is listed above, and its facts are read next.");
    focusDocument(linked.grant_document_id);
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex max-w-xl flex-col gap-3">
      <SelectField label="Vault document" id={ids.document} defaultValue="" error={fieldErrors.vault_document_id}>
        <option value="" disabled>
          Choose a document
        </option>
        {documents.map((d) => (
          <option key={d.id} value={d.id}>
            {d.label}
          </option>
        ))}
      </SelectField>
      <SelectField label="Kind of document" id={ids.kind} defaultValue="" error={fieldErrors.kind}>
        <option value="" disabled>
          Choose a kind
        </option>
        {GRANT_DOC_KINDS.map((k) => (
          <option key={k} value={k}>
            {DOC_KIND_LABELS[k]}
          </option>
        ))}
      </SelectField>
      <FocusedError id={`${uid}error`} message={Object.keys(fieldErrors).length > 0 ? null : error} />
      <p role="status" className="meta min-h-5">
        {status}
      </p>
      <div>
        <Button type="submit" focusableWhenDisabled disabled={busy}>
          {busy ? "Linking…" : "Use as grant evidence"}
        </Button>
      </div>
    </form>
  );
}
