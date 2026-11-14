"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useState } from "react";
import { FocusedError } from "@/components/focused-error";
import { SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { startGrantUpload } from "@/lib/actions/grant-documents";
import { finishVaultUpload } from "@/lib/actions/vault";
import { LINK_MAX_FILE_BYTES } from "@/lib/funding/thresholds";
import { DOC_KIND_LABELS, GRANT_DOC_KINDS, type GrantDocKind } from "@/lib/grants/documents";
import { loadBrowserSupabase, OFFLINE_MESSAGE } from "@/lib/supabase/lazy-browser";
import { fromBase64, seal } from "@/lib/vault/crypto";
import { declaredType, DOCX, documentContext, GRANT_UPLOAD_TYPES, sniffType } from "@/lib/vault/files";

const MB = LINK_MAX_FILE_BYTES / (1024 * 1024);
const TYPE_WORDS = "Upload a PDF or a Word (DOCX) file";

// A grant upload (spec §9.3, ruling T11-a), the vault's own browser encryption as VaultUpload runs it: the server makes the pending row of
// class grant_evidence, bound to the workspace's company, with its link, and issues a data key; the browser seals the file with it (bound
// to that row) and sends the sealed bytes straight to Storage; the vault's own finish checks it arrived, which queues its reading. The file's
// own name is never sent. Its type comes from its first bytes: a PDF, or a DOCX (a zip, so only when the browser also says it is one, or
// sends no type for a file named .docx: declaredType).
// The Upload button keeps the focus while busy (focusableWhenDisabled) and after, so the focus never drops to the page (T11-k).
export function DocumentUpload({ workspaceId }: { workspaceId: number }) {
  const router = useRouter();
  const uid = useId();
  const ids = { kind: `${uid}kind`, file: `${uid}file` };
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  function stop(message: string | null, fields: Record<string, string> = {}) {
    setError(fields.kind || fields.file ? null : message);
    setFieldErrors(fields);
    setStatus("");
    setBusy(false);
    const first = fields.kind ? ids.kind : fields.file ? ids.file : null;
    if (first) document.getElementById(first)?.focus();
  }

  async function upload(form: HTMLFormElement) {
    const data = new FormData(form);
    const kind = String(data.get(ids.kind) ?? "");
    const file = data.get(ids.file);
    if (!kind) return stop(null, { kind: "Choose what kind of document this is" });
    if (!(file instanceof File) || file.name === "") return stop(null, { file: "Choose a file" });
    if (file.size === 0) return stop(null, { file: "This file is empty" });
    if (file.size > LINK_MAX_FILE_BYTES) return stop(null, { file: `Files can be at most ${MB} MB` }); // before reading it
    const mime = sniffType(new Uint8Array(await file.slice(0, 16).arrayBuffer()), declaredType(file));
    if (!mime || !Object.hasOwn(GRANT_UPLOAD_TYPES, mime)) return stop(null, { file: TYPE_WORDS });

    setStatus("Encrypting the file…");
    const begun = await startGrantUpload({ workspace_id: workspaceId, kind: kind as GrantDocKind, mime, size: file.size });
    if (!begun.ok) {
      const fields = begun.fieldErrors ?? {};
      return stop(begun.error, { ...(fields.kind && { kind: fields.kind }), ...((fields.mime || fields.size) && { file: (fields.mime || fields.size)! }) });
    }
    const { id, path, uploadToken, key } = begun.data;
    const sealed = await seal(fromBase64(key), new Uint8Array(await file.arrayBuffer()), documentContext(id, "grant_evidence"));

    setStatus("Uploading…");
    const createBrowserSupabase = await loadBrowserSupabase(); // loaded on upload, not with the page
    if (!createBrowserSupabase) return stop(OFFLINE_MESSAGE);
    // sealed bytes only (the bucket takes nothing else), and no cache may keep them
    const sent = await createBrowserSupabase().storage.from("vault").uploadToSignedUrl(path, uploadToken, sealed, { contentType: "application/octet-stream", cacheControl: "0" });
    if (sent.error) return stop("Could not upload the file. Try again.");
    const finished = await finishVaultUpload({ id });
    if (!finished.ok) return stop(finished.error);

    form.reset();
    setError(null);
    setFieldErrors({});
    setStatus("Saved to the vault. It is listed above.");
    setBusy(false);
    router.refresh();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setFieldErrors({});
    setStatus("");
    try {
      await upload(event.currentTarget);
    } catch {
      // WebCrypto exists only on https pages (and localhost); any other failure gets the plain message, never an error's own text
      stop(globalThis.crypto?.subtle ? "Could not upload the file. Check your connection and try again." : "Secure upload needs a secure (https) connection.");
    }
  }

  return (
    <form method="post" onSubmit={onSubmit} noValidate className="flex max-w-xl flex-col gap-3">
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
      <TextField
        label="File"
        id={ids.file}
        type="file"
        accept={`.pdf,.docx,application/pdf,${DOCX}`}
        hint={`PDF or Word (DOCX), up to ${MB} MB. The file is encrypted before it leaves this browser.`}
        error={fieldErrors.file}
      />
      <FocusedError id={`${uid}error`} message={error} />
      <p role="status" className="meta min-h-5">
        {status}
      </p>
      <div>
        <Button type="submit" focusableWhenDisabled disabled={busy}>
          {busy ? "Uploading…" : "Upload"}
        </Button>
      </div>
    </form>
  );
}
