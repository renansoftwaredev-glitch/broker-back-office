"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { A2pSection } from "@/components/a2p-form";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { checkTwilio, connectTwilio, disconnectProvider } from "@/lib/actions/connections";

// The Twilio card's controls (engine Task 27), for owners and admins: paste the Account SID and the Auth Token and press Connect (two
// steps); Check again; Disconnect with a confirm. The account's numbers and buying a new one are on Settings, Phone numbers (Task R4b-4;
// F2-O, EN963: one list, which the card links to). Staff see the card in words only (connections-panel.tsx).
// The Auth Token field is a password field that is cleared after each try and never filled back in.

export function TwilioControls({ clientId, connection }: { clientId: number; connection: "connected" | "invalid" | "pending" | null }) {
  // After Disconnect the buttons go away with the connection: the card's sentence stays here, and focus moves to the Account SID field,
  // which is always on the card (WCAG 2.4.3).
  const [notice, setNotice] = useState("");
  function disconnected(message: string) {
    setNotice(message);
    document.getElementById("twilio_account_sid")?.focus();
  }
  return (
    <div className="flex flex-col gap-4">
      <p role="status" className="text-sm">{notice}</p>
      <ConnectForm clientId={clientId} again={connection !== null} />
      {connection !== null && <CheckAndDisconnect clientId={clientId} onDisconnected={disconnected} />}
      {connection === "connected" && <A2pSection clientId={clientId} />}
    </div>
  );
}

function ConnectForm({ clientId, again }: { clientId: number; again: boolean }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const errorId = useId();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const form = new FormData(event.currentTarget);
    const token = event.currentTarget.elements.namedItem("twilio_auth_token") as HTMLInputElement;
    const done = await submit(() => connectTwilio({ client_id: clientId, account_sid: String(form.get("twilio_account_sid") ?? ""), auth_token: String(form.get("twilio_auth_token") ?? "") }));
    token.value = ""; // never kept on the page
    if (!done) return;
    setStatus("Twilio connected.");
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3" aria-label="Connect Twilio">
      <TextField label="Account SID" id="twilio_account_sid" autoComplete="off" spellCheck={false} hint="On your Twilio Console home page, under Account Info." error={fieldErrors.account_sid} />
      <TextField label="Auth Token" id="twilio_auth_token" type="password" autoComplete="off" hint="Next to the Account SID. Press Show, then copy it." error={fieldErrors.auth_token} />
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

function CheckAndDisconnect({ clientId, onDisconnected }: { clientId: number; onDisconnected(message: string): void }) {
  const router = useRouter();
  const { formRef, busy, error, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const [confirming, setConfirming] = useState(false);
  const errorId = useId();
  // focus follows the confirm: to "Yes, disconnect Twilio" when it opens, back to Disconnect when it is cancelled (WCAG 2.4.3)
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
    if (!(await submit(() => checkTwilio({ client_id: clientId })))) return;
    setStatus("Twilio says this account is active.");
    router.refresh();
  }
  async function disconnect() {
    setStatus("");
    const done = await submit(() => disconnectProvider({ client_id: clientId, provider: "twilio" }));
    if (!done) return setConfirming(false);
    onDisconnected(done.message);
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={(event) => event.preventDefault()} noValidate className="flex flex-col gap-2" aria-label="Twilio connection">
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
          <p className="text-sm">Disconnect Twilio? Texts stop until it is connected again. Your numbers stay in your Twilio account.</p>
          <div className="flex flex-wrap gap-2">
            <Button ref={yesRef} type="button" variant="destructive" disabled={busy} onClick={disconnect} aria-describedby={described}>Yes, disconnect Twilio</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
          </div>
        </div>
      )}
      <FormError id={errorId} message={error} />
      <p role="status" className="min-h-5 text-sm">{status}</p>
    </form>
  );
}
