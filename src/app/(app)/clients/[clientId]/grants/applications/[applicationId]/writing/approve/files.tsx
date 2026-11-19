"use client";

import { type FormEvent, useRef, useState } from "react";
import { StepUp } from "@/components/funding/step-up";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { createExport } from "@/lib/actions/grant-exports";

// The files section's controls (grant writer Phase 4 Task 22, spec §15, §18): make an internal draft (DOCX or PDF) of the current text,
// with what it lists to fix before the client package (ruling T21-a), and download a file made earlier. The download asks the route, which
// rebuilds a draft (or reads the stored package) and checks its hash: a refusal comes back in its words (GR115 for a file that can no
// longer be made exactly) and shows here; a package that needs a fresh authenticator code asks for one first, as the signed copy does.

const UNREACHABLE = "Could not reach the server. Check your connection and try again.";
const FORMATS = [["docx", "Word document (DOCX)"], ["pdf", "PDF"]] as const;
const plural = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "point" : "points"}`;

/** "Make a draft file". The new file joins the list below (the action refreshes the page). `primary` (Task 24): the page's one primary action
 *  when no sign-off or the release is the writing guide's current step. */
export function MakeDraft({ clientId, proposalId, primary = true }: { clientId: number; proposalId: number; primary?: boolean }) {
  const { formRef, busy, error, submit } = useSubmit();
  const [listed, setListed] = useState<string[] | null>(null);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const format = new FormData(event.currentTarget).get("format") === "pdf" ? "pdf" : "docx";
    setListed(null);
    const made = await submit(() => createExport(clientId, proposalId, format));
    if (made) setListed(made.listed);
  }
  return (
    <form ref={formRef} aria-label="Make a draft file" onSubmit={(event) => void onSubmit(event)} className="flex min-w-0 flex-col gap-3">
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">File type</legend>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {FORMATS.map(([value, words]) => (
            <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md border px-4 text-sm has-checked:border-primary has-checked:ring-1 has-checked:ring-primary">
              <input type="radio" name="format" value={value} defaultChecked={value === "docx"} className="size-4" />
              {words}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <Button type="submit" variant={primary ? "default" : "outline"} focusableWhenDisabled disabled={busy}>{busy ? "Making the file…" : "Make a draft file"}</Button>
      </div>
      <p role="status" className="max-w-[70ch] text-sm empty:sr-only">
        {listed === null ? "" : listed.length === 0 ? "The draft file is made. It is in the list below. It lists nothing to fix."
          : `The draft file is made. It is in the list below. It lists ${plural(listed.length)} to fix before the client package:`}
      </p>
      {listed !== null && listed.length > 0 && (
        <ul aria-label="To fix before the client package" className="flex max-w-[70ch] list-disc flex-col gap-1 pl-5 text-sm [overflow-wrap:anywhere]">
          {listed.map((words) => <li key={words}>{words}</li>)}
        </ul>
      )}
      <FormError id="make-draft-error" message={error} />
    </form>
  );
}

/** Download for one file. `label` names it for the button ("the PDF draft made on …"). The file is saved, never shown in the page. */
export function DownloadFile({ exportId, label }: { exportId: number; label: string }) {
  const holder = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState(0); // a new code form each time the server asks for one
  const [asking, setAsking] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setBusy(true);
    setError(null);
    setStatus("Making the file…");
    let answer: Response;
    try {
      answer = await fetch(`/api/grants/exports/${exportId}`, { cache: "no-store" });
    } catch {
      setBusy(false);
      setStatus("");
      return setError(UNREACHABLE);
    }
    setBusy(false);
    if (answer.status === 401) {
      setAsking(true);
      setCode((n) => n + 1);
      return setStatus("Enter a code from your authenticator app to continue.");
    }
    setAsking(false);
    if (!answer.ok) {
      setStatus("");
      if (answer.status === 404) return setError("This file is no longer here. Reload the page.");
      return setError(answer.headers.get("content-type")?.startsWith("text/plain") ? await answer.text() : "Could not download the file. Try again.");
    }
    const name = /filename="([^"]+)"/.exec(answer.headers.get("content-disposition") ?? "")?.[1] ?? "application-file";
    const url = URL.createObjectURL(new Blob([await answer.arrayBuffer()], { type: "application/octet-stream" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.hidden = true;
    holder.current?.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setStatus("Downloaded.");
  }

  return (
    <div ref={holder} className="flex min-w-0 flex-col items-start gap-1 sm:max-w-xs sm:items-end sm:text-right">
      <Button type="button" variant="outline" size="sm" focusableWhenDisabled disabled={busy} aria-label={`Download ${label}`} onClick={() => void download()}>
        {busy ? "Downloading…" : "Download"}
      </Button>
      <p role="status" className="meta empty:sr-only">{status}</p>
      <FormError id={`export-${exportId}-error`} message={error} />
      {asking && (
        <StepUp
          key={code}
          onVerified={() => void download()}
          onCancel={() => {
            setAsking(false);
            setStatus("");
          }}
        />
      )}
    </div>
  );
}
