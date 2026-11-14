"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useRef, useState } from "react";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { beginVaultUpload, finishVaultUpload } from "@/lib/actions/vault";
import { LINK_MAX_FILE_BYTES } from "@/lib/funding/thresholds";
import { loadBrowserSupabase, OFFLINE_MESSAGE } from "@/lib/supabase/lazy-browser";
import { fromBase64, seal } from "@/lib/vault/crypto";
import { CLASS_LABELS, documentContext, isPlainText, OFFERED_CLASSES, sniffType, type VaultClass } from "@/lib/vault/files";

// Moved to lib/vault/files so pure code can use it; other forms still import it from here.
export { CLASS_LABELS };

const MB = LINK_MAX_FILE_BYTES / (1024 * 1024);
// the server's field names, as this form calls them
const FIELDS: Record<string, string> = { class: "vault_class", mime: "vault_file", size: "vault_file" };

// The file's type from its bytes, never from its name or the browser's guess: the first 16 bytes for a PDF, JPEG, PNG or HEIC. A dispute
// letter may also be plain text, which has no first bytes to tell it by, so the whole letter must be clean UTF-8 text (FC49).
async function fileType(file: File, cls: string): Promise<string | null> {
  const sniffed = sniffType(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
  if (sniffed) return sniffed;
  if (cls === "dispute_letter" && isPlainText(new Uint8Array(await file.arrayBuffer()))) return "text/plain";
  return null;
}

// Uploads a file to the vault: the server issues a data key for a new row, the browser seals the file with it (bound to that row, ruling
// FR19) and sends the sealed bytes straight to Storage with the signed upload token, then the server checks it arrived. The file's own
// name is never sent: the vault names it by its type and a number. `classes` narrows the types offered (with one, it is chosen already).
// `lenderId` (Task QF-2, F4): a lender agreement uploaded on that lender's page is that lender's.
export function VaultUpload({
  clientId,
  contactId,
  opportunityId,
  lenderId,
  classes = OFFERED_CLASSES,
}: {
  clientId: number;
  contactId: number | null;
  opportunityId: number | null;
  lenderId?: number;
  classes?: readonly VaultClass[];
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  // QF-2 review M4: ids of their own, so two uploads on one page (the deal's Documents and its Mark funded panel) never share one
  const uid = useId();
  const ids: Record<string, string> = { vault_class: `${uid}class`, vault_file: `${uid}file` };
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  function stop(message: string | null, fields: Record<string, string> = {}) {
    setError(message);
    setFieldErrors(fields);
    setStatus("");
    setBusy(false);
    const first = Object.keys(fields)[0];
    if (first && ids[first]) document.getElementById(ids[first])?.focus();
  }

  async function upload(form: HTMLFormElement) {
    const data = new FormData(form);
    const cls = String(data.get(ids.vault_class!) ?? "");
    const file = data.get(ids.vault_file!);
    if (!cls) return stop(null, { vault_class: "Choose what kind of document this is" });
    if (!(file instanceof File) || file.name === "") return stop(null, { vault_file: "Choose a file" });
    if (file.size === 0) return stop(null, { vault_file: "This file is empty" });
    if (file.size > LINK_MAX_FILE_BYTES) return stop(null, { vault_file: `Files can be at most ${MB} MB` }); // before reading it
    const mime = await fileType(file, cls);
    if (!mime) return stop(null, { vault_file: cls === "dispute_letter" ? "Upload a PDF, JPEG, PNG or HEIC file, or a plain text letter" : "Upload a PDF, JPEG, PNG or HEIC file" });

    setStatus("Encrypting the file…");
    const begun = await beginVaultUpload({
      client_id: clientId, contact_id: contactId, opportunity_id: opportunityId, ...(lenderId !== undefined && { lender_id: lenderId }), class: cls as VaultClass, mime, size: file.size,
    });
    if (!begun.ok) {
      const fields = Object.fromEntries(Object.entries(begun.fieldErrors ?? {}).map(([key, message]) => [FIELDS[key] ?? key, message]));
      return stop(begun.fieldErrors ? null : begun.error, fields);
    }
    const { id, path, uploadToken, key } = begun.data;
    const sealed = await seal(fromBase64(key), new Uint8Array(await file.arrayBuffer()), documentContext(id, cls as VaultClass));

    setStatus("Uploading…");
    // sealed bytes only (the bucket takes nothing else), and no cache may keep them
    const createBrowserSupabase = await loadBrowserSupabase(); // loaded on upload, not with the page
    if (!createBrowserSupabase) return stop(OFFLINE_MESSAGE);
    const sent = await createBrowserSupabase().storage.from("vault").uploadToSignedUrl(path, uploadToken, sealed, { contentType: "application/octet-stream", cacheControl: "0" });
    if (sent.error) return stop("Could not upload the file. Try again.");
    const finished = await finishVaultUpload({ id });
    if (!finished.ok) return stop(finished.error);

    form.reset();
    setError(null);
    setFieldErrors({});
    setStatus("File saved to the vault.");
    setBusy(false);
    router.refresh();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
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
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <SelectField label="Document type" id={ids.vault_class!} defaultValue={classes.length === 1 ? classes[0] : ""} error={fieldErrors.vault_class}>
        <option value="" disabled>
          Choose a type
        </option>
        {classes.map((cls) => (
          <option key={cls} value={cls}>
            {CLASS_LABELS[cls]}
          </option>
        ))}
      </SelectField>
      <TextField
        label="File"
        id={ids.vault_file!}
        type="file"
        accept=".pdf,.jpg,.jpeg,.png,.heic,.txt,application/pdf,image/jpeg,image/png,image/heic,text/plain"
        // QF-2 review M3: the plain-text sentence only where dispute letters are offered
        hint={`PDF, JPEG, PNG or HEIC, up to ${MB} MB.${classes.includes("dispute_letter") ? " Dispute letters may also be plain text." : ""} The file is encrypted before it leaves this browser.`}
        error={fieldErrors.vault_file}
      />
      <FormError id={`${uid}error`} message={error} />
      <p role="status" className="meta min-h-5">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          Upload
        </Button>
      </div>
    </form>
  );
}
