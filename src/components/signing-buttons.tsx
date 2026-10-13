"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { StepUp } from "@/components/funding/step-up";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { sendSigningAgain } from "@/lib/actions/signing";

// Documents & Contracts for staff (engine Task 84b): Send again, and the signed copy's download. Each says what happened in a live region.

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
