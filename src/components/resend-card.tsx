"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { checkResendDomain, connectResend, disconnectProvider } from "@/lib/actions/connections";
import { type DomainView, KEY_HINT, RECORD_STATUS_WORDS, type ResendRecord } from "@/lib/connectors/resend/spec";

// The Resend card's controls (engine Task 58), for owners and admins: paste the client's own Full access key, its domain and the From
// address and press Connect; the DNS records to add, each exactly as Resend gave it with its own Copy button; "Check again" until the
// domain says Verified; Disconnect with a confirm. The key field is a password field that is cleared after each try and never filled back
// in. Staff see the card in words only (connections-panel.tsx).

export function ResendControls({ clientId, connection }: { clientId: number; connection: "connected" | "invalid" | "pending" | null }) {
  const [view, setView] = useState<DomainView | null>(null);
  // After Disconnect the buttons go away with the connection: the card's sentence stays here, and focus moves to the key field (WCAG 2.4.3).
  const [notice, setNotice] = useState("");
  function disconnected(message: string) {
    setView(null);
    setNotice(message);
    document.getElementById("resend_api_key")?.focus();
  }
  return (
    <div className="flex flex-col gap-4">
      <p role="status" className="text-sm">{notice}</p>
      <ConnectForm clientId={clientId} again={connection !== null} onView={setView} />
      {connection !== null && <CheckAndDisconnect clientId={clientId} onView={setView} onDisconnected={disconnected} />}
      {view && <Records view={view} />}
    </div>
  );
}

function ConnectForm({ clientId, again, onView }: { clientId: number; again: boolean; onView(view: DomainView): void }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const errorId = useId();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const form = new FormData(event.currentTarget);
    const key = event.currentTarget.elements.namedItem("resend_api_key") as HTMLInputElement;
    const view = await submit(() =>
      connectResend({
        client_id: clientId,
        api_key: String(form.get("resend_api_key") ?? ""),
        domain: String(form.get("resend_domain") ?? ""),
        from_email: String(form.get("resend_from") ?? ""),
      }),
    );
    key.value = ""; // never kept on the page
    if (!view) return;
    onView(view);
    setStatus(view.sendable ? "Resend connected. The domain is verified." : "Resend connected. Add these records at your domain host, then press Check again.");
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3" aria-label="Connect Resend">
      <TextField label="API key" id="resend_api_key" type="password" autoComplete="off" hint={KEY_HINT} error={fieldErrors.api_key} />
      <TextField label="Domain" id="resend_domain" autoComplete="off" spellCheck={false} hint="The domain your email comes from, like mail.yourbusiness.com." error={fieldErrors.domain} />
      <TextField label="From address" id="resend_from" type="email" autoComplete="off" spellCheck={false} hint="An address on that domain, like hello@mail.yourbusiness.com." error={fieldErrors.from_email} />
      <div>
        <Button type="submit" disabled={busy} aria-describedby={error ? errorId : undefined}>
          {busy ? "Connecting…" : again ? "Connect again" : "Connect"}
        </Button>
      </div>
      <FormError id={errorId} message={error} />
      <p role="status" className="min-h-5 text-sm">{status}</p>
    </form>
  );
}

function CheckAndDisconnect({ clientId, onView, onDisconnected }: { clientId: number; onView(view: DomainView): void; onDisconnected(message: string): void }) {
  const router = useRouter();
  const { formRef, busy, error, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const [confirming, setConfirming] = useState(false);
  const errorId = useId();
  // focus follows the confirm: to "Yes, disconnect Resend" when it opens, back to Disconnect when it is cancelled (WCAG 2.4.3)
  const yesRef = useRef<HTMLButtonElement>(null);
  const disconnectRef = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (confirming) yesRef.current?.focus();
    else if (asked.current) disconnectRef.current?.focus();
  }, [confirming]);
  const described = error ? errorId : undefined;

  async function check() {
    setStatus("");
    const view = await submit(() => checkResendDomain({ client_id: clientId }));
    if (!view) return;
    onView(view);
    setStatus(`${view.domain}: ${view.words}.`);
    router.refresh();
  }
  async function disconnect() {
    setStatus("");
    const done = await submit(() => disconnectProvider({ client_id: clientId, provider: "resend" }));
    if (!done) return setConfirming(false);
    onDisconnected(done.message);
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={(event) => event.preventDefault()} noValidate className="flex flex-col gap-2" aria-label="Resend connection">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={check} aria-describedby={described}>Check again</Button>
        {!confirming && (
          <Button
            ref={disconnectRef}
            type="button"
            variant="outline"
            disabled={busy}
            aria-describedby={described}
            onClick={() => {
              asked.current = true;
              setConfirming(true);
            }}
          >
            Disconnect
          </Button>
        )}
      </div>
      {confirming && (
        <div className="flex flex-col gap-2">
          <p className="text-sm">Disconnect Resend? Email from your domain stops until it is connected again. Your domain stays in your Resend account.</p>
          <div className="flex flex-wrap gap-2">
            <Button ref={yesRef} type="button" variant="destructive" disabled={busy} onClick={disconnect} aria-describedby={described}>Yes, disconnect Resend</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
          </div>
        </div>
      )}
      <FormError id={errorId} message={error} />
      <p role="status" className="min-h-5 text-sm">{status}</p>
    </form>
  );
}

// "TXT record resend._domainkey": a record named by its type and host, for the Copy button and its confirmation.
const recordName = (r: ResendRecord) => `${r.type} record ${r.name}`;

function Records({ view }: { view: DomainView }) {
  const [copied, setCopied] = useState("");
  async function copy(record: ResendRecord) {
    try {
      await navigator.clipboard.writeText(record.value);
      setCopied(`Copied the value of ${recordName(record)}.`);
    } catch {
      setCopied("Copy did not work here: select the value and copy it.");
    }
  }
  const replies = view.replies;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-sm font-medium">
        {view.domain}: {view.words}
      </p>
      {view.dmarc && <p className="text-sm text-destructive">{view.dmarc}</p>}
      {!view.sendable && (
        <p className="meta">Add each record at the company that hosts your domain&apos;s DNS. It can take a while before Resend finds them; press Check again.</p>
      )}
      <RecordList label="DNS records to add" records={view.records} onCopy={copy} />
      {/* Task R6d-3: the reply subdomain, where replies to the client's email come back into Conversations */}
      {replies && (
        <>
          <p className="text-sm font-medium">
            Replies, {replies.domain}: {replies.words}
          </p>
          {!replies.receiving && replies.records.length > 0 && (
            <p className="meta">Add this record too, at the same DNS host, so replies to your email come back into Conversations. Then press Check again.</p>
          )}
          <RecordList label="DNS record for replies" records={replies.records} onCopy={copy} />
        </>
      )}
      <p role="status" className="min-h-5 text-sm">{copied}</p>
    </div>
  );
}

function RecordList({ label, records, onCopy }: { label: string; records: ResendRecord[]; onCopy(record: ResendRecord): void }) {
  if (records.length === 0) return null;
  return (
    <ul aria-label={label} className="flex flex-col gap-3">
      {records.map((r) => (
        <li key={`${r.type} ${r.name} ${r.value}`} className="flex min-w-0 flex-col gap-1 rounded-md border p-3 text-sm">
          <p className="font-medium">
            {r.type} · {r.name}
            {r.priority !== undefined && ` · Priority ${r.priority}`}
            {r.ttl && ` · TTL ${r.ttl}`}
          </p>
          <p className="font-mono text-xs break-all">{r.value}</p>
          <p className="meta">{RECORD_STATUS_WORDS[r.status] ?? r.status}</p>
          <div>
            <Button type="button" variant="outline" size="sm" onClick={() => onCopy(r)} aria-label={`Copy the value of ${recordName(r)}`}>Copy</Button>
          </div>
        </li>
      ))}
    </ul>
  );
}
