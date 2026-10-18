"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState, useTransition } from "react";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useConnectionsNotice } from "@/components/connection-row";
import { useSubmit } from "@/components/use-submit";
import { connectAuthorizeNet, connectCalendly, disconnectProvider, startStripeConnect } from "@/lib/actions/connections";

// "Connect Stripe" on the Stripe card (engine Task 26), for owners and admins: the first of two clicks. The action sends the browser to
// Stripe's own page (the second click is Stripe's Connect) and answers only when it refuses, in words shown here. Its redirect is Next's
// to finish, so it is rethrown inside the transition rather than read as a failure (as GoogleConnect).
export function StripeConnect({ clientId, again }: { clientId: number; again: boolean }) {
  const errorId = useId();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        const refused = await startStripeConnect({ client_id: clientId });
        if (!refused.ok) setError(refused.error);
      } catch (thrown) {
        unstable_rethrow(thrown); // the redirect to Stripe's page
        setError("Could not reach the server. Check your connection and try again.");
      }
    });
  }

  return (
    <form method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-2">
      <div>
        <Button type="submit" disabled={pending} aria-describedby={error ? errorId : undefined}>
          {pending ? "Opening Stripe…" : again ? "Connect Stripe again" : "Connect Stripe"}
        </Button>
      </div>
      <FormError id={errorId} message={error} />
    </form>
  );
}

// "Disconnect" with a confirm (EN28 16), for owners and admins, on a card that has no controls of its own for it (Google, Stripe): one
// button, then "Yes, disconnect <name>". After it the button goes with the connection; the card's one sentence on what to check at the
// provider stays here and takes focus (WCAG 2.4.3), so this control stays mounted while the page refreshes.
// `outside` (fix round 1, I3): this row leaves the list once its connection is gone (a card the pack hides, C01), so the words, as
// "Disconnected <name>. …", go to the list's own status line (ConnectionsNotice), which takes focus and outlives the refresh.
export function DisconnectControl({ clientId, provider, name, connected, question, outside = false }: { clientId: number; provider: string; name: string; connected: boolean; question: string; outside?: boolean }) {
  const say = useConnectionsNotice();
  const router = useRouter();
  const { formRef, busy, error, submit } = useSubmit();
  const [notice, setNotice] = useState("");
  const [confirming, setConfirming] = useState(false);
  const errorId = useId();
  const yesRef = useRef<HTMLButtonElement>(null);
  const disconnectRef = useRef<HTMLButtonElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (confirming) yesRef.current?.focus();
    else if (asked.current) disconnectRef.current?.focus();
  }, [confirming]);
  const described = error ? errorId : undefined;

  async function disconnect() {
    const done = await submit(() => disconnectProvider({ client_id: clientId, provider }));
    if (!done) return setConfirming(false);
    asked.current = false;
    setConfirming(false);
    if (outside && say) say(done.message.replace(/^Disconnected\./, `Disconnected ${name}.`));
    else {
      setNotice(done.message);
      noticeRef.current?.focus();
    }
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={(event) => event.preventDefault()} noValidate className="flex flex-col gap-2" aria-label={`${name} connection`}>
      {connected && !confirming && (
        <div>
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
        </div>
      )}
      {connected && confirming && (
        <div className="flex flex-col gap-2">
          <p className="text-sm">{question}</p>
          <div className="flex flex-wrap gap-2">
            <Button ref={yesRef} type="button" variant="destructive" disabled={busy} onClick={disconnect} aria-describedby={described}>
              Yes, disconnect {name}
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
          </div>
        </div>
      )}
      <FormError id={errorId} message={error} />
      <p ref={noticeRef} tabIndex={-1} role="status" className="min-h-5 text-sm outline-none">{notice}</p>
    </form>
  );
}

// "Connect" on the Authorize.net card (engine Task 41), for owners and admins: paste the API Login ID, the Transaction Key and the Signature
// Key, press Connect. The two keys are password fields, cleared after each try and never filled back in. When Authorize.net would not
// let the app add its webhook, the address to add by hand is shown with what to do (Ruling EN192 6).
export function AuthorizeNetConnect({ clientId, again }: { clientId: number; again: boolean }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const [byHand, setByHand] = useState<string | null>(null);
  const errorId = useId();
  const statusRef = useRef<HTMLParagraphElement>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    setByHand(null);
    const form = event.currentTarget;
    const value = (name: string) => String(new FormData(form).get(name) ?? "");
    const done = await submit(() =>
      connectAuthorizeNet({ client_id: clientId, api_login_id: value("anet_login_id"), transaction_key: value("anet_transaction_key"), signature_key: value("anet_signature_key") }),
    );
    for (const name of ["anet_transaction_key", "anet_signature_key"]) (form.elements.namedItem(name) as HTMLInputElement).value = ""; // never kept on the page
    if (!done) return;
    setStatus(done.madeDefault ? "Authorize.net connected. It is now the default payment provider." : "Authorize.net connected.");
    setByHand(done.webhook);
    statusRef.current?.focus();
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3" aria-label="Connect Authorize.net">
      <TextField label="API Login ID" id="anet_login_id" autoComplete="off" spellCheck={false} hint="In Authorize.net: Account, API Credentials and Keys." error={fieldErrors.api_login_id} />
      <TextField label="Transaction Key" id="anet_transaction_key" type="password" autoComplete="off" hint="Make a new one on the same page and paste it here." error={fieldErrors.transaction_key} />
      <TextField label="Signature Key" id="anet_signature_key" type="password" autoComplete="off" hint="Make a new one on the same page. It lets the app check that payment news comes from Authorize.net." error={fieldErrors.signature_key} />
      <div>
        <Button type="submit" disabled={busy} aria-describedby={error ? errorId : undefined}>
          {busy ? "Connecting…" : again ? "Connect again" : "Connect"}
        </Button>
      </div>
      <FormError id={errorId} message={error} />
      <p ref={statusRef} tabIndex={-1} role="status" className="min-h-5 text-sm outline-none">
        {status}
        {byHand && (
          <>
            {" "}Authorize.net did not let the app add its webhook, so payments are not confirmed here yet. In Authorize.net, open Account, then Webhooks,
            add this address with every payment event, and set it to active: <span className="[overflow-wrap:anywhere] font-mono">{byHand}</span>
          </>
        )}
      </p>
    </form>
  );
}

// "Connect" on the Calendly card (engine Task 48), for owners and admins: paste a personal access token, press Connect. The token is a
// password field, cleared after each try and never filled back in; the app keeps it in Vault and adds its one webhook in Calendly.
export function CalendlyConnect({ clientId, again }: { clientId: number; again: boolean }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const errorId = useId();
  const statusRef = useRef<HTMLParagraphElement>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const field = event.currentTarget.elements.namedItem("calendly_token") as HTMLInputElement;
    const token = field.value;
    field.value = ""; // never kept on the page
    const done = await submit(() => connectCalendly({ client_id: clientId, token }));
    if (!done) return;
    setStatus(done.message);
    statusRef.current?.focus();
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex max-w-md flex-col gap-3" aria-label="Connect Calendly">
      <TextField
        label="Personal access token"
        id="calendly_token"
        type="password"
        autoComplete="off"
        spellCheck={false}
        hint="Paste it once. It is kept locked away and never shown again."
        error={fieldErrors.token}
      />
      <div>
        <Button type="submit" disabled={busy} aria-describedby={error ? errorId : undefined}>
          {busy ? "Connecting…" : again ? "Connect again" : "Connect"}
        </Button>
      </div>
      <p className="meta">Connecting adds one webhook to your Calendly account. Disconnect removes it.</p>
      <FormError id={errorId} message={error} />
      <p ref={statusRef} tabIndex={-1} role="status" className="min-h-5 text-sm outline-none">{status}</p>
    </form>
  );
}
