"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { StepUp } from "@/components/funding/step-up";
import { FormError } from "@/components/text-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { archiveSigningTemplate, sendSigningAgain, startInPerson, voidSigning } from "@/lib/actions/signing";

// Documents & Contracts for staff (engine Task 84b): Send again, and the signed copy's download; Task 85a: Void and Sign in person; Task
// 85b: Archive a template. Each says what happened in a live region.

const UNREACHABLE = "Could not reach the server. Check your connection and try again.";

/** Send again: a fresh link to the contact's current email; the earlier link stops working (EN152). */
export function SendAgainButton({ clientId, requestId, title }: { clientId: number; requestId: number; title: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function again() {
    setBusy(true);
    setError(null);
    setStatus("Sending…");
    const result = await sendSigningAgain({ client_id: clientId, request_id: requestId }).catch(() => ({ ok: false as const, error: UNREACHABLE }));
    setBusy(false);
    if (!result.ok) {
      setStatus("");
      return setError(result.error);
    }
    setStatus(result.data.emailed ? "Sent again. The earlier link no longer works." : "Saved, but the email has not gone yet. It is tried again within the hour.");
    router.refresh();
  }

  return (
    <span className="flex flex-col items-start gap-1">
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void again()}>
        Send again<span className="sr-only"> {title}</span>
      </Button>
      <span role="status" className="meta min-h-5">
        {status}
      </span>
      <FormError id={`send-again-${requestId}-error`} message={error} />
    </span>
  );
}

/**
 * The signed copy for staff with the vault power (Ruling EN149): the route checks it, a fresh MFA and logs the open for review. When the
 * server asks for a fresh code, the code form shows here, then the download is asked for again. The file is saved, never shown in the page.
 */
export function SignedCopyButton({ clientId, requestId }: { clientId: number; requestId: number }) {
  const holder = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState(0); // a new code form each time the server asks for one
  const [asking, setAsking] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function open() {
    setBusy(true);
    setError(null);
    setStatus("Checking your access…");
    let answer: Response;
    try {
      answer = await fetch(`/clients/${clientId}/documents/${requestId}/signed`, { cache: "no-store" });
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
      return setError(answer.headers.get("content-type")?.startsWith("text/plain") ? await answer.text() : "Could not open the signed copy. Try again.");
    }
    const url = URL.createObjectURL(new Blob([await answer.arrayBuffer()], { type: "application/octet-stream" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `signed-${requestId}.pdf`;
    link.hidden = true;
    holder.current?.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setStatus("Downloaded the signed copy.");
  }

  return (
    <div ref={holder} className="flex flex-col items-start gap-2">
      <Button type="button" disabled={busy} onClick={() => void open()}>
        Download signed copy
      </Button>
      <p role="status" className="meta min-h-5">
        {status}
      </p>
      <FormError id={`signed-copy-${requestId}-error`} message={error} />
      {asking && (
        <StepUp
          key={code}
          onVerified={() => void open()}
          onCancel={() => {
            setAsking(false);
            setStatus("");
          }}
        />
      )}
    </div>
  );
}

/**
 * Void (Task 85a): one confirm, with an optional reason. Every link stops working and every signer who had one is told by email. For the
 * sender, owners and admins (the page shows it only to them; the database checks again).
 */
export function VoidButton({ clientId, requestId }: { clientId: number; requestId: number }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reasonId = `void-${requestId}-reason`;

  async function confirm(reason: string) {
    setBusy(true);
    setError(null);
    setStatus("Voiding…");
    const result = await voidSigning({ client_id: clientId, request_id: requestId, reason }).catch(() => ({ ok: false as const, error: UNREACHABLE }));
    setBusy(false);
    if (!result.ok) {
      setStatus("");
      return setError(result.error);
    }
    setAsking(false);
    setStatus(`Voided. ${result.data.told === 1 ? "1 signer was" : `${result.data.told} signers were`} told by email.`);
    router.refresh();
  }

  return (
    <div className="flex flex-col items-start gap-2">
      {asking ? (
        <form
          method="post"
          className="flex w-full flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void confirm(String(new FormData(event.currentTarget).get("reason") ?? ""));
          }}
        >
          <p className="text-sm">Voiding stops this document for everyone. Every signing link stops working, and each signer who had one is told by email.</p>
          <label htmlFor={reasonId} className="text-sm font-medium">
            Why (optional)
          </label>
          <textarea id={reasonId} name="reason" maxLength={500} rows={2} className="rounded-md border border-border bg-card px-3 py-2 text-base" />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="destructive" disabled={busy}>
              Void and tell the signers
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setAsking(false)}>
              Keep it
            </Button>
          </div>
        </form>
      ) : (
        <Button type="button" variant="outline" onClick={() => setAsking(true)}>
          Void
        </Button>
      )}
      <p role="status" className="meta min-h-5">
        {status}
      </p>
      <FormError id={`void-${requestId}-error`} message={error} />
    </div>
  );
}

/**
 * Sign in person (Task 85a): the member hosts the signer whose turn it is on this device. One click makes the one-use link (15 minutes
 * [A]); a second opens the signing page in a new tab to hand over. The member is recorded as host on the signer's events.
 */
export function InPersonButton({ clientId, signerId, name }: { clientId: number; signerId: number; name: string }) {
  const [busy, setBusy] = useState(false);
  const [path, setPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    const result = await startInPerson({ client_id: clientId, signer_id: signerId }).catch(() => ({ ok: false as const, error: UNREACHABLE }));
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setPath(result.data.path);
  }

  return (
    <div className="mt-2 flex flex-col items-start gap-1">
      {path ? (
        <a href={path} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline", size: "sm" })}>
          Open the signing page<span className="sr-only"> for {name}</span>
        </a>
      ) : (
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void start()}>
          Sign in person<span className="sr-only"> with {name}</span>
        </Button>
      )}
      <p role="status" className="meta min-h-5">
        {path ? `Hand the device to ${name}. The page works once, for 15 minutes.` : ""}
      </p>
      <FormError id={`in-person-${signerId}-error`} message={error} />
    </div>
  );
}

/** Archive a template (Task 85b; owners and admins): it is no longer offered; documents already sent from it are not changed. */
export function ArchiveTemplateButton({ clientId, templateId, name }: { clientId: number; templateId: number; name: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function archive() {
    setBusy(true);
    setError(null);
    setStatus("Archiving…");
    const result = await archiveSigningTemplate({ client_id: clientId, template_id: templateId }).catch(() => ({ ok: false as const, error: UNREACHABLE }));
    setBusy(false);
    if (!result.ok) {
      setStatus("");
      return setError(result.error);
    }
    setStatus("Archived.");
    router.refresh();
  }

  return (
    <span className="flex flex-col items-start gap-1">
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void archive()}>
        Archive<span className="sr-only"> {name}</span>
      </Button>
      <span role="status" className="meta min-h-5">
        {status}
      </span>
      <FormError id={`archive-template-${templateId}-error`} message={error} />
    </span>
  );
}
