"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useRef, useState } from "react";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { sendForSignature } from "@/lib/actions/signing";
import { beginVaultUpload, finishVaultUpload } from "@/lib/actions/vault";
import { loadBrowserSupabase, OFFLINE_MESSAGE } from "@/lib/supabase/lazy-browser";
import { fromBase64, seal } from "@/lib/vault/crypto";
import { documentContext, sniffType } from "@/lib/vault/files";

// Send for signature (engine Task 84b), on a contact and on a deal: the contact is the page's (and the deal, on a deal), so one form and one
// click send it. The document is a saved contract, a PDF uploaded here (sealed in this browser and stored in the vault as a contract, as
// the vault's own upload), or text typed here (the server makes the PDF). The exclusions tick starts unticked and lists, in words, what
// may not be signed this way (`excluded`, src/lib/signing/disclosure.ts). Errors come back as the server words them; the outcome is said
// in a live region.

const MAX_BYTES = 10 * 1024 * 1024; // the signing PDF limit (MAX_PDF_BYTES in src/lib/signing/pdf.ts)
const UNREACHABLE = "Could not reach the server. Check your connection and try again.";
type Source = "saved" | "upload" | "text";

export function SendForSignatureForm({
  clientId, contactId, contact, deals, dealId, contracts, excluded,
}: {
  clientId: number;
  contactId: number;
  contact: { name: string; email: string | null };
  deals: { id: number; name: string }[];
  dealId: number | null;
  contracts: { id: number; file_name: string }[];
  excluded: string[];
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const listId = useId();
  const [source, setSource] = useState<Source>(contracts.length > 0 ? "saved" : "upload");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  if (!contact.email) return <p className="meta">Add an email address to this contact to send a document for signature.</p>;

  function stop(message: string | null, fields: Record<string, string> = {}) {
    setError(message);
    setFieldErrors(fields);
    setStatus("");
    setBusy(false);
    const first = Object.keys(fields)[0];
    if (first) formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  }

  // a PDF chosen here, into the vault as a contract of this contact (and deal); its id
  async function uploaded(file: File, opportunityId: number | null): Promise<number | null> {
    if (file.size === 0) return (stop(null, { file: "This file is empty" }), null);
    if (file.size > MAX_BYTES) return (stop(null, { file: "Use a PDF of 10 MB or less" }), null);
    if (sniffType(new Uint8Array(await file.slice(0, 16).arrayBuffer())) !== "application/pdf") return (stop(null, { file: "Choose a PDF file" }), null);
    setStatus("Encrypting the file…");
    const begun = await beginVaultUpload({ client_id: clientId, contact_id: contactId, opportunity_id: opportunityId, class: "contract", mime: "application/pdf", size: file.size });
    if (!begun.ok) return (stop(begun.error), null);
    const { id, path, uploadToken, key } = begun.data;
    const sealed = await seal(fromBase64(key), new Uint8Array(await file.arrayBuffer()), documentContext(id, "contract"));
    setStatus("Uploading…");
    const createBrowserSupabase = await loadBrowserSupabase();
    if (!createBrowserSupabase) return (stop(OFFLINE_MESSAGE), null);
    const sent = await createBrowserSupabase().storage.from("vault").uploadToSignedUrl(path, uploadToken, sealed, { contentType: "application/octet-stream", cacheControl: "0" });
    if (sent.error) return (stop("Could not upload the file. Try again."), null);
    const finished = await finishVaultUpload({ id });
    if (!finished.ok) return (stop(finished.error), null);
    return id;
  }

  async function send(form: HTMLFormElement) {
    const data = new FormData(form);
    const deal = Number(data.get("opportunity_id") || 0) || null;
    const days = Number(data.get("expires_in_days"));
    const every = Number(data.get("remind_every_days"));
    const fields: Record<string, string> = {};
    if (!String(data.get("title") ?? "").trim()) fields.title = "Give the document a title";
    if (!Number.isInteger(days) || days < 1 || days > 60) fields.expires_in_days = "Use 1 to 60 days";
    if (!Number.isInteger(every) || every < 0 || every > 14) fields.remind_every_days = "Use 0 to 14 days";
    const file = data.get("file");
    if (source === "upload" && !(file instanceof File && file.name !== "")) fields.file = "Choose a PDF file";
    if (source === "saved" && !data.get("document_id")) fields.document_id = "Choose a saved contract";
    if (source === "text" && !String(data.get("body") ?? "").trim()) fields.body = "Type the document's text";
    if (Object.keys(fields).length > 0) return stop(null, fields);

    let documentId: number | undefined = source === "saved" ? Number(data.get("document_id")) : undefined;
    if (source === "upload") {
      const id = await uploaded(file as File, deal);
      if (id === null) return;
      documentId = id;
    }
    setStatus("Sending…");
    const result = await sendForSignature({
      client_id: clientId,
      contact_id: contactId,
      opportunity_id: deal,
      title: String(data.get("title") ?? ""),
      source: source === "text" ? "text" : "upload",
      ...(documentId !== undefined && { document_id: documentId }),
      ...(source === "text" && { body: String(data.get("body") ?? "") }),
      expires_in_days: days,
      remind_every_days: every,
      not_excluded: data.get("not_excluded") === "on",
    });
    if (!result.ok) return stop(result.fieldErrors ? null : result.error, result.fieldErrors ?? {});
    form.reset();
    setSource(contracts.length > 0 ? "saved" : "upload");
    setError(null);
    setFieldErrors({});
    setBusy(false);
    setStatus(result.data.emailed ? "Sent for signature." : "Saved, but the email has not gone yet. Open the document to see why; it is tried again within the hour.");
    router.refresh();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setFieldErrors({});
    setStatus("");
    try {
      await send(event.currentTarget);
    } catch {
      stop(globalThis.crypto?.subtle ? UNREACHABLE : "Secure upload needs a secure (https) connection.");
    }
  }

  const choice = (value: Source, label: string) => (
    <label className="flex min-h-6 items-center gap-2 text-sm">
      <input type="radio" name="source" value={value} checked={source === value} onChange={() => setSource(value)} />
      {label}
    </label>
  );

  return (
    <form ref={formRef} method="post" noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      <p className="text-sm [overflow-wrap:anywhere]">
        To {contact.name} ({contact.email})
      </p>
      {deals.length > 0 && (
        <SelectField label="Deal" id="opportunity_id" defaultValue={dealId ?? ""} error={fieldErrors.opportunity_id}>
          <option value="">No deal</option>
          {deals.map((d) => (
            <option key={d.id} value={d.id}>{d.name}</option>
          ))}
        </SelectField>
      )}
      <TextField label="Title" id="title" maxLength={200} autoComplete="off" error={fieldErrors.title} />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Document</legend>
        {choice("saved", "Choose a saved contract")}
        {choice("upload", "Upload a PDF")}
        {choice("text", "Write the text")}
      </fieldset>
      {source === "saved" &&
        (contracts.length > 0 ? (
          <SelectField label="Saved contract" id="document_id" defaultValue="" error={fieldErrors.document_id}>
            <option value="" disabled>Choose a contract</option>
            {contracts.map((c) => (
              <option key={c.id} value={c.id}>{c.file_name}</option>
            ))}
          </SelectField>
        ) : (
          <p className="meta">No contract is saved for this client yet. Upload a PDF or write the text.</p>
        ))}
      {source === "upload" && (
        <TextField label="PDF file" id="file" type="file" accept=".pdf,application/pdf" hint="Up to 10 MB and 100 pages. The file is encrypted before it leaves this browser." error={fieldErrors.file} />
      )}
      {source === "text" && <TextAreaField label="Text" id="body" maxLength={50_000} rows={8} error={fieldErrors.body} hint="We turn it into a PDF with the title on top." />}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField label="Link works for (days)" id="expires_in_days" type="number" inputMode="numeric" min={1} max={60} defaultValue={30} error={fieldErrors.expires_in_days} />
        <TextField
          label="Remind every (days)"
          id="remind_every_days"
          type="number"
          inputMode="numeric"
          min={0}
          max={14}
          defaultValue={3}
          hint="0 turns reminders off. At most 3 reminders are sent."
          error={fieldErrors.remind_every_days}
        />
      </div>
      <div className="flex flex-col gap-2">
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="not_excluded" className="mt-1" aria-describedby={listId} />
          <span>This document is none of the kinds listed below, which cannot be signed this way.</span>
        </label>
        <ul id={listId} className="meta ml-6 list-disc">
          {excluded.map((kind) => (
            <li key={kind}>{kind}</li>
          ))}
        </ul>
      </div>
      <FormError id="send-for-signature-error" message={error} />
      <p role="status" className="meta min-h-5">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          Send for signature
        </Button>
      </div>
    </form>
  );
}
