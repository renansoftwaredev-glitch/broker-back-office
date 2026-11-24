"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { StepUp } from "@/components/funding/step-up";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { openLastFour } from "@/lib/actions/programs";
import { documentScanStatus, openVaultItem } from "@/lib/actions/vault";
import { fromBase64, unseal } from "@/lib/vault/crypto";
import { documentContext, openedType } from "@/lib/vault/files";

// One vault item to open: a document (downloaded) or a number (shown). `name` is the file name or the kind of number. An application
// pack (Task 22) asks for `copy` (a Copy button beside the number) and, for a question about the last 4 SSN digits, `lastFour`: the server
// opens the number as any open and sends back only its last 4 digits. `defaultReason` starts the reason chosen (a pack: "submission");
// the user can change it, and the server still requires one. `reasonText` goes with that reason to the access log (a lender package,
// Task 24: "Submission to <lender>"); another reason sends its own text.
export type VaultItem = { kind: "document" | "value"; id: number; name: string; lastFour?: boolean; copy?: boolean; defaultReason?: Reason; reasonText?: string };

const REASONS = [
  ["review", "Review"],
  ["submission", "Submission to a lender"],
  ["client_request", "Client request"],
  ["other", "Other"],
] as const;
type Reason = (typeof REASONS)[number][0];

// The file goes to the user's downloads and is never opened in this page: a blob of type application/octet-stream behind a download
// link, so a file made to look like a web page cannot render, or run script, in the app's origin. The link sits in the dialog because the
// rest of the page is inert while it is open.
function saveFile(bytes: Uint8Array, name: string, into: HTMLElement) {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.hidden = true;
  into.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// grants Task 11 (T11-c, spec §11): a document a grant workspace links says what its malware check found before it opens. A loan document
// no grant workspace links reads null and shows nothing new. A check that could not be read warns as an unscanned file does.
const SCAN_WARNINGS: Record<string, { words: string; blocks: boolean }> = {
  unscanned: { words: "No scanner has checked this file. Open it only if you trust where it came from: a file that was not checked could carry malware.", blocks: false },
  unknown: { words: "This file's malware check could not be read. Open it only if you trust where it came from: a file that was not checked could carry malware.", blocks: false },
  infected: { words: "This file did not pass the malware check, so it cannot be opened.", blocks: true },
  scan_failed: { words: "The malware check could not finish on this file, so it cannot be opened.", blocks: true },
};

// Asks why the item is being opened, then opens it. A modal <dialog>: focus stays inside it, Escape closes it, and focus goes back to the
// button that opened it. When the server asks for a fresh code (step-up), the code form takes the reason form's place and, once verified,
// the same open is sent again. A number shows only until the dialog closes: closing it unmounts it (VaultPanel).
export function VaultOpenDialog({ item, onClose }: { item: VaultItem; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState<"reason" | "code" | "done">("reason");
  const [reason, setReason] = useState<Reason | null>(item.defaultReason ?? null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [value, setValue] = useState<string | null>(null);
  const [codeRound, setCodeRound] = useState(0); // a new code form each time the server asks for a code
  const [failures, setFailures] = useState(0);
  // a document's malware check (undefined while it is read); a value has none
  const [scan, setScan] = useState<string | null | undefined>(item.kind === "document" ? undefined : null);
  const verb = item.kind === "document" ? "Open" : "Reveal";
  const warning = scan ? (SCAN_WARNINGS[scan] ?? null) : null;

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  useEffect(() => {
    if (item.kind !== "document") return;
    documentScanStatus({ id: item.id }).then(
      (result) => setScan(result.ok ? result.data.scan : "unknown"),
      () => setScan("unknown"),
    );
  }, [item.kind, item.id]);
  // After a failure focus goes to the first field in error, else to the reason (the chosen one, or the first): the form it shows on may
  // have just replaced the code form, whose focused button is gone. The reason is a radio group described by its error (aria-invalid does
  // not apply to radios).
  useEffect(() => {
    if (failures === 0) return;
    const root = dialog.current;
    const field = Object.keys(fieldErrors).length > 0 && !fieldErrors.reason ? root?.querySelector<HTMLElement>('[aria-invalid="true"]') : null;
    (field ?? root?.querySelector<HTMLElement>('input[name="reason"]:checked') ?? root?.querySelector<HTMLElement>('input[name="reason"]'))?.focus();
  }, [failures]); // eslint-disable-line react-hooks/exhaustive-deps -- runs once per failure, after its fields have rendered

  // A failure goes back to the reason form, where its message shows.
  function stop(message: string | null, fields: Record<string, string> = {}) {
    setFailures((n) => n + 1);
    setStep("reason");
    setError(message);
    setFieldErrors(fields);
    setStatus("");
    setBusy(false);
  }

  async function open() {
    setBusy(true);
    setError(null);
    setFieldErrors({});
    setStatus("Checking your access…");
    let result: Awaited<ReturnType<typeof openVaultItem | typeof openLastFour>>;
    try {
      // no reason chosen: the server answers with "Choose why you are opening it"
      const why = { reason: reason as Reason, reason_text: reason === "other" ? text : reason === item.defaultReason ? (item.reasonText ?? "") : "" };
      result = item.lastFour ? await openLastFour({ id: item.id, ...why }) : await openVaultItem({ kind: item.kind, id: item.id, ...why });
    } catch {
      return stop("Could not reach the server. Check your connection and try again.");
    }
    if (!result.ok) return stop(result.fieldErrors ? null : result.error, result.fieldErrors);
    const data = result.data;
    if ("stepUp" in data) {
      setStep("code");
      setCodeRound((n) => n + 1);
      setStatus("Enter a code from your authenticator app to continue.");
      return setBusy(false);
    }
    if ("value" in data) {
      setValue(data.value);
      setStep("done");
      setStatus("The number is shown below. It is hidden again when you close this.");
      return setBusy(false);
    }
    setStatus("Downloading…");
    let name: string;
    try {
      const response = await fetch(data.url, { cache: "no-store" });
      if (!response.ok) throw new Error("download failed");
      const plain = await unseal(fromBase64(data.key), new Uint8Array(await response.arrayBuffer()), documentContext(item.id, data.class));
      // SEC-1: the bytes are checked again here, and the file is named by what they are (the upload's own check)
      const ext = openedType(plain, data.mime);
      if (ext === null) return stop("This file is not the type it was saved as, so it was not downloaded. Ask an owner to check it.");
      name = data.file_name.replace(/\.[a-z]+$/, "") + `.${ext}`;
      saveFile(plain, name, dialog.current!);
    } catch {
      return stop("Could not download the file. Try again.");
    }
    setStep("done");
    setStatus(`Downloaded ${name}.`);
    setBusy(false);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void open();
  }

  const close = () => dialog.current?.close();

  async function copy(shown: string) {
    try {
      await navigator.clipboard.writeText(shown);
      setStatus("Copied. It is hidden again when you close this.");
    } catch {
      setStatus("Could not copy. Select the number and copy it.");
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="vault-open-title"
      aria-describedby={warning ? "vault-open-warning" : undefined}
      onClose={onClose}
      className="m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
    >
      <h2 id="vault-open-title" className="section-title break-words">
        {verb} {item.name}
      </h2>
      <p role="status" className="meta mt-1 min-h-5">
        {status}
      </p>
      {warning && (
        <div
          id="vault-open-warning"
          className={`mt-3 flex flex-col items-start gap-1.5 rounded-lg border p-3 text-sm ${warning.blocks ? "border-destructive/30 bg-destructive-soft" : "border-warning/30 bg-warning-soft"}`}
        >
          <Chip tone={warning.blocks ? "danger" : "warning"}>{warning.blocks ? "Cannot be opened" : "Not scanned for malware"}</Chip>
          <p>{warning.words}</p>
        </div>
      )}

      {step === "reason" && (
        <form method="post" onSubmit={onSubmit} noValidate className="mt-4 flex flex-col gap-4">
          <fieldset className="flex flex-col gap-2" aria-describedby={fieldErrors.reason ? "vault-reason-error" : undefined}>
            <legend className="mb-1 text-sm font-medium">Why are you opening it?</legend>
            {REASONS.map(([key, label]) => (
              <label key={key} className="flex min-h-6 items-center gap-2 text-sm">
                <input type="radio" name="reason" value={key} checked={reason === key} onChange={() => setReason(key)} />
                {label}
              </label>
            ))}
            <FormError id="vault-reason-error" message={fieldErrors.reason ?? null} />
          </fieldset>
          {reason === "other" && (
            <TextField label="Reason" id="reason_text" autoComplete="off" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} error={fieldErrors.reason_text} />
          )}
          <p className="meta">Every open is recorded with your name, the reason and the time.</p>
          <FormError id="vault-open-error" message={error} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || scan === undefined || warning?.blocks === true}>
              {verb}
            </Button>
          </div>
        </form>
      )}

      {step === "code" && <StepUp key={codeRound} onVerified={() => void open()} onCancel={close} />}

      {step === "done" && (
        <div className="mt-4 flex flex-col gap-4">
          {value !== null && <p className="font-mono text-lg tracking-wide break-all">{value}</p>}
          <div className="flex justify-end gap-2">
            {value !== null && item.copy && (
              <Button type="button" variant="outline" onClick={() => void copy(value)}>
                Copy
              </Button>
            )}
            <Button type="button" onClick={close} autoFocus>
              Close
            </Button>
          </div>
        </div>
      )}
    </dialog>
  );
}
