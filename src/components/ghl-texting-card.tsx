"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { confirmGhlA2p, disableGhlTexting, enableGhlTexting } from "@/lib/actions/connections";
import { A2P_CONFIRM_WORDS } from "@/lib/connectors/ghl-sms/spec";

// The GoHighLevel texting card's controls (engine Task 70), for owners and admins: "Text through GoHighLevel", then "Turn on" (two clicks);
// "Turn off" with a confirm; and the owner's tick that this client's own GoHighLevel location shows its approved campaign (EN134). Staff
// read the card in words only (connections-panel.tsx). Replies and STOP come by a poll, so there is no address or key to copy (EN131).

const box = "size-4 shrink-0 accent-primary";

export function GhlTextingControls({ clientId, connection, a2p }: { clientId: number; connection: "connected" | "invalid" | null; a2p: boolean }) {
  const [notice, setNotice] = useState("");
  return (
    <div className="flex flex-col gap-4">
      <p role="status" className="min-h-5 text-sm">{notice}</p>
      {connection !== "connected" && <TurnOn clientId={clientId} again={connection === "invalid"} onDone={setNotice} />}
      {connection !== null && <TurnOff clientId={clientId} onDone={setNotice} />}
      {connection === "connected" && <ConfirmA2p clientId={clientId} approved={a2p} />}
    </div>
  );
}

function TurnOn({ clientId, again, onDone }: { clientId: number; again: boolean; onDone(message: string): void }) {
  const router = useRouter();
  const { formRef, busy, error, submit } = useSubmit();
  const [asking, setAsking] = useState(false);
  const errorId = useId();
  const turnOnRef = useRef<HTMLButtonElement>(null);
  const startRef = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asking) turnOnRef.current?.focus();
    else if (asked.current) startRef.current?.focus();
  }, [asking]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onDone("");
    if (!(await submit(() => enableGhlTexting({ client_id: clientId })))) return;
    onDone("GoHighLevel texting is on. Texts wait until this client's own texting campaign is confirmed below.");
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-2" aria-label="Turn on GoHighLevel texting">
      {!asking ? (
        <div>
          <Button
            ref={startRef}
            type="button"
            disabled={busy}
            onClick={() => {
              asked.current = true;
              setAsking(true);
            }}
          >
            {again ? "Turn on GoHighLevel texting again" : "Text through GoHighLevel"}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-sm">
            This client&apos;s texts will go out from its own GoHighLevel account, and replies come back here within about 5 minutes. The
            GoHighLevel key needs the Conversations permissions (send and read).
          </p>
          <div className="flex flex-wrap gap-2">
            <Button ref={turnOnRef} type="submit" disabled={busy} aria-describedby={error ? errorId : undefined}>{busy ? "Turning on…" : "Turn on"}</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setAsking(false)}>Cancel</Button>
          </div>
        </div>
      )}
      <FormError id={errorId} message={error} />
    </form>
  );
}

function TurnOff({ clientId, onDone }: { clientId: number; onDone(message: string): void }) {
  const router = useRouter();
  const { formRef, busy, error, submit } = useSubmit();
  const [confirming, setConfirming] = useState(false);
  const errorId = useId();
  const yesRef = useRef<HTMLButtonElement>(null);
  const offRef = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (confirming) yesRef.current?.focus();
    else if (asked.current) offRef.current?.focus();
  }, [confirming]);

  async function turnOff() {
    onDone("");
    const done = await submit(() => disableGhlTexting({ client_id: clientId }));
    if (!done) return setConfirming(false);
    onDone(done.message);
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={(event) => event.preventDefault()} noValidate className="flex flex-col gap-2" aria-label="GoHighLevel texting">
      {!confirming ? (
        <div>
          <Button
            ref={offRef}
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              asked.current = true;
              setConfirming(true);
            }}
          >
            Turn off
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-sm">Turn off GoHighLevel texting? Texts wait until it is on again. The GoHighLevel connection stays.</p>
          <div className="flex flex-wrap gap-2">
            <Button ref={yesRef} type="button" variant="destructive" disabled={busy} onClick={turnOff} aria-describedby={error ? errorId : undefined}>
              Yes, turn off GoHighLevel texting
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
          </div>
        </div>
      )}
      <FormError id={errorId} message={error} />
    </form>
  );
}

function ConfirmA2p({ clientId, approved }: { clientId: number; approved: boolean }) {
  const router = useRouter();
  const { formRef, busy, error, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const errorId = useId();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const ticked = new FormData(event.currentTarget).get("ghl_a2p") === "on";
    setStatus("");
    if (!(await submit(() => confirmGhlA2p({ client_id: clientId, approved: ticked })))) return;
    setStatus(ticked ? "Saved. Texts can go out through GoHighLevel." : "Saved. Texts wait until the campaign is confirmed.");
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-2" aria-label="GoHighLevel texting registration">
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="ghl_a2p" defaultChecked={approved} className={`${box} mt-0.5`} aria-describedby="ghl_a2p-hint" />
        <span>
          This client&apos;s own GoHighLevel account shows an approved texting campaign
          <span id="ghl_a2p-hint" className="block text-muted-foreground">{A2P_CONFIRM_WORDS} This app&apos;s own approval does not count.</span>
        </span>
      </label>
      <div>
        <Button type="submit" variant="outline" disabled={busy} aria-describedby={error ? errorId : undefined}>Save</Button>
      </div>
      <FormError id={errorId} message={error} />
      <p role="status" className="min-h-5 text-sm">{status}</p>
    </form>
  );
}
