"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { A2pSection } from "@/components/a2p-form";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { attachTwilioNumbers, buyTwilioNumber, checkTwilio, connectTwilio, disconnectProvider, findTwilioNumber, listTwilioNumbers } from "@/lib/actions/connections";
import { buyLabel, NUMBER_STATE_WORDS, NUMBER_WARNING, type TwilioNumber } from "@/lib/connectors/twilio/spec";

// The Twilio card's controls (engine Task 27), for owners and admins: paste the Account SID and the Auth Token and press Connect (two
// steps); Check again; Disconnect with a confirm; the account's numbers with a tick each and "Use these numbers"; and Find a number, which
// shows Twilio's monthly price before the explicit "Buy this number" click. Staff see the card in words only (connections-panel.tsx).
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
      {connection === "connected" && <Numbers clientId={clientId} />}
      {connection === "connected" && <FindNumber clientId={clientId} />}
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

function Numbers({ clientId }: { clientId: number }) {
  const router = useRouter();
  const { formRef, busy, error: submitError, fieldErrors, submit } = useSubmit();
  const [tickError, setTickError] = useState<string | null>(null);
  // the words for the ticks themselves, never "Check the highlighted fields." with nothing highlighted (review M6)
  const error = tickError ?? fieldErrors.provider_refs ?? submitError;
  const [numbers, setNumbers] = useState<TwilioNumber[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const errorId = useId();

  const [version, setVersion] = useState(0); // read again after numbers are added
  useEffect(() => {
    let live = true;
    listTwilioNumbers({ client_id: clientId }).then(
      (result) => {
        if (!live) return;
        if (result.ok) setNumbers(result.data.numbers);
        else setLoadError(result.error);
      },
      () => live && setLoadError("Could not reach the server. Check your connection and try again."),
    );
    return () => {
      live = false;
    };
  }, [clientId, version]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const refs = new FormData(event.currentTarget).getAll("twilio_number").map(String);
    setTickError(refs.length === 0 ? "Tick at least one number." : null);
    if (refs.length === 0) return;
    const done = await submit(() => attachTwilioNumbers({ client_id: clientId, provider_refs: refs }));
    if (!done) return;
    const said = [
      done.attached.length ? `Texting through Trifecta now: ${done.attached.join(", ")}.` : "",
      done.elsewhere.length ? `Used elsewhere, so not added: ${done.elsewhere.join(", ")}.` : "",
      // EN143: Twilio changed where the number's calls go when it joined texting
      done.voice_changed?.length ? `Twilio changed where calls to ${done.voice_changed.join(", ")} go. Check the call settings in your Twilio Console.` : "",
    ];
    setStatus(said.filter(Boolean).join(" "));
    setVersion((v) => v + 1);
    router.refresh();
  }

  if (loadError) return <FormError id={`${errorId}-load`} message={loadError} />;
  if (!numbers) return <p className="meta" role="status">Reading the numbers in this Twilio account…</p>;
  const free = numbers.filter((n) => n.state !== "ours");
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-2">
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium">Numbers in this Twilio account</legend>
        {numbers.length === 0 && <p className="meta">This Twilio account has no numbers yet. Find one below.</p>}
        {numbers.map((n) => (
          <label key={n.provider_ref} className="flex min-h-6 items-center gap-2 text-sm">
            <input type="checkbox" name="twilio_number" value={n.provider_ref} disabled={n.state === "ours"} defaultChecked={n.state === "ours"} className="size-4" />
            <span>
              {n.name === n.e164 ? n.e164 : `${n.name} (${n.e164})`}: {NUMBER_STATE_WORDS[n.state]}
            </span>
          </label>
        ))}
      </fieldset>
      {free.length > 0 && (
        <>
          <p className="meta">{NUMBER_WARNING}</p>
          <div>
            <Button type="submit" variant="outline" disabled={busy} aria-describedby={error ? errorId : undefined}>Use these numbers</Button>
          </div>
        </>
      )}
      <FormError id={errorId} message={error} />
      <p role="status" className="min-h-5 text-sm">{status}</p>
    </form>
  );
}

function FindNumber({ clientId }: { clientId: number }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [found, setFound] = useState<{ e164: string; name: string; monthly_price: string } | null>(null);
  const [status, setStatus] = useState("");
  const errorId = useId();

  async function onFind(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    setFound(null);
    const area = String(new FormData(event.currentTarget).get("twilio_area_code") ?? "");
    setFound(await submit(() => findTwilioNumber({ client_id: clientId, area_code: area })));
  }
  async function buy() {
    if (!found) return;
    setStatus("");
    const done = await submit(() => buyTwilioNumber({ client_id: clientId, e164: found.e164, monthly_price: found.monthly_price }));
    setFound(null); // a second buy needs a new search and price
    if (!done) return;
    setStatus(`Bought ${done.e164}. It texts through Trifecta now.`);
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onFind} noValidate className="flex flex-col gap-2" aria-label="Find a number">
      <TextField label="Area code" id="twilio_area_code" inputMode="numeric" maxLength={3} hint="A new local number from Twilio, in your client's Twilio account." error={fieldErrors.area_code} />
      <div>
        <Button type="submit" variant="outline" disabled={busy}>Find a number</Button>
      </div>
      {found && (
        <div className="flex flex-col gap-2">
          <p className="text-sm">
            {found.name}: ${found.monthly_price} a month, the price Twilio gives for a local number.
          </p>
          <div>
            <Button type="button" disabled={busy} onClick={buy} className="h-auto py-2 text-left whitespace-normal">{buyLabel(found.monthly_price)}</Button>
          </div>
        </div>
      )}
      <FormError id={errorId} message={error} />
      <p role="status" className="min-h-5 text-sm">{status}</p>
    </form>
  );
}
