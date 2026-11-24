"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, type RefObject, useEffect, useRef, useState } from "react";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import { sendContactMessage } from "@/lib/actions/messages";
import { requestPayment } from "@/lib/actions/payments";
import type { ActionResult } from "@/lib/actions/result";

// One-off customer messages on the contact page (engine Task 38): "Request a payment" (amount, what it is for, text or email, Send) and
// "Send a message" (text or email, a subject for email, the message, Send). Each form makes a request id when it opens, so a double click
// sends once; a text the sending rules refuse says why, and when its email may go the form offers "Send it by email" in one click (the
// same request, so the same payment link). The timeline shows each message once it is sent.

type Channel = "sms" | "email";
type Sent = { message_id: number; status: string };
const SENT_WORDS: Record<string, string> = { sent: "Sent.", demo: "Demo: not sent.", sending: "Sending." };

export function useOneOff() {
  const router = useRouter();
  const form = useSubmit();
  const request = useRef<string>(crypto.randomUUID());
  const [offer, setOffer] = useState(false);
  const [notice, setNotice] = useState("");
  const status = useRef<HTMLParagraphElement>(null);
  // review M2 (WCAG 2.4.3): a failed "Send it by email" removes the button that had focus; once the form is enabled again, focus goes to
  // its Send button, next to the alert that says why
  const [failures, setFailures] = useState(0);
  const { formRef } = form;
  useEffect(() => {
    if (failures > 0 && (!document.activeElement || document.activeElement === document.body)) formRef.current?.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus();
  }, [failures, formRef]);
  // a new request: a fresh id (so a changed amount or text never reuses a provider's key, Task 38's carry) and no email offer
  function renew() {
    request.current = crypto.randomUUID();
    setOffer(false);
  }
  // one try; a refused text keeps its request id for "Send it by email", anything else starts a new one
  async function send(run: (requestId: string) => Promise<ActionResult<Sent>>): Promise<boolean> {
    setOffer(false);
    setNotice("");
    let emailInstead = false;
    const sent = await form.submit(async () => {
      const result = await run(request.current);
      emailInstead = !result.ok && result.emailInstead === true;
      return result;
    });
    if (!emailInstead) renew();
    setOffer(emailInstead);
    if (!sent) {
      setFailures((n) => n + 1);
      return false;
    }
    setNotice(SENT_WORDS[sent.status] ?? "Sent.");
    status.current?.focus(); // "Send it by email", if pressed, is gone: focus goes to what happened (WCAG 2.4.3)
    router.refresh();
    return true;
  }
  return { ...form, offer, notice, status, send, renew };
}

export function ChannelChoice({ name, channel, onChange }: { name: string; channel: Channel; onChange: (channel: Channel) => void }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-1">
      <legend className="mb-1 text-sm font-medium">Send by</legend>
      {(["sms", "email"] as const).map((value) => (
        <label key={value} className="flex min-h-6 items-center gap-2 text-sm">
          <input type="radio" name={name} value={value} className="size-4" checked={channel === value} onChange={() => onChange(value)} />
          {value === "sms" ? "Text" : "Email"}
        </label>
      ))}
    </fieldset>
  );
}

type OutcomeProps = { id: string; error: string | null; fieldErrors: Record<string, string>; offer: boolean; notice: string; status: RefObject<HTMLParagraphElement | null>; busy: boolean; onEmail: () => void };
// review M5 (the funding offer policy): a status-only client's customers get status texts only
export const STATUS_ONLY_HINT = "Texts to this client's contacts are status updates only. Send offers by email.";
// Ruling EN968 (F2-N fix round 1): on funding a person's own text goes to anyone who agreed to texts, with no offer or amount
export const FUNDING_TEXT_HINT = "Texts go only to people who agreed to texts. Send offers and amounts by email.";

export function Outcome({ id, error, fieldErrors, offer, notice, status, busy, onEmail }: OutcomeProps) {
  return (
    <>
      <FormError id={`${id}-error`} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      {offer && (
        <Button type="button" variant="outline" className="w-fit" disabled={busy} onClick={onEmail}>
          Send it by email
        </Button>
      )}
      <p ref={status} role="status" tabIndex={-1} className="min-h-5 text-sm">
        {notice}
      </p>
    </>
  );
}

// `deals`: the contact's open deals; the link's invoice goes on the one chosen, so its payment is recorded there (Task 38's carry). Changing the
// amount or what it is for starts a new request (a fresh provider key), so "Send it by email" never resends other values.
export function RequestPaymentForm({ contactId, hasPhone, statusOnly, deals = [] }: { contactId: number; hasPhone: boolean; statusOnly: boolean; deals?: { id: number; name: string }[] }) {
  const { formRef, busy, error, fieldErrors, offer, notice, status, send, renew } = useOneOff();
  const [channel, setChannel] = useState<Channel>(hasPhone ? "sms" : "email");
  async function go(form: HTMLFormElement, by: Channel) {
    const data = new FormData(form);
    const deal = Number(data.get("pay-deal") ?? "");
    const done = await send((request_id) =>
      requestPayment({
        contact_id: contactId,
        opportunity_id: deal > 0 ? deal : null,
        amount: String(data.get("pay-amount") ?? ""),
        description: String(data.get("pay-description") ?? ""),
        channel: by,
        request_id,
        deposit: data.get("pay-deposit") === "on",
      }),
    );
    if (done) form.reset();
  }
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void go(event.currentTarget, channel);
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} onKeyDown={stopEnterSubmit} noValidate className="flex flex-col gap-3">
      <TextField label="Amount" id="pay-amount" inputMode="decimal" autoComplete="off" error={fieldErrors.amount} onChange={renew} />
      <TextField label="What it is for" id="pay-description" autoComplete="off" maxLength={200} error={fieldErrors.description} onChange={renew} />
      {deals.length > 0 && (
        <SelectField label="Deal (optional)" id="pay-deal" defaultValue="" hint="The payment is recorded on this deal." error={fieldErrors.opportunity_id} onChange={renew}>
          <option value="">No deal</option>
          {deals.map((deal) => (
            <option key={deal.id} value={deal.id}>
              {deal.name}
            </option>
          ))}
        </SelectField>
      )}
      {/* Task 101: a deposit: its payment asks for no review and does not mark the job done */}
      <label className="flex min-h-6 items-start gap-2 text-sm">
        <input type="checkbox" name="pay-deposit" className="mt-0.5 size-4 shrink-0" aria-describedby="pay-deposit-hint" />
        <span>
          This is a deposit
          <span id="pay-deposit-hint" className="block text-muted-foreground">Paying it does not ask for a review or mark the job done.</span>
        </span>
      </label>
      <ChannelChoice name="pay-channel" channel={channel} onChange={setChannel} />
      {statusOnly && <p className="meta">{STATUS_ONLY_HINT}</p>}
      <Button type="submit" disabled={busy} className="w-fit">
        Send
      </Button>
      <Outcome
        id="pay"
        error={error}
        fieldErrors={fieldErrors}
        offer={offer}
        notice={notice}
        status={status}
        busy={busy}
        onEmail={() => {
          setChannel("email");
          if (formRef.current) void go(formRef.current, "email");
        }}
      />
    </form>
  );
}

// `channel`: the one to start on (the funding deal page's "Email Dana" opens it on email, F1-6a fix round 1, EN654 (c)); else a text when
// the contact has a phone.
export function SendMessageForm({ contactId, hasPhone, statusOnly, funding = false, channel: start }: { contactId: number; hasPhone: boolean; statusOnly: boolean; funding?: boolean; channel?: Channel }) {
  const { formRef, busy, error, fieldErrors, offer, notice, status, send } = useOneOff();
  const [channel, setChannel] = useState<Channel>(start ?? (hasPhone ? "sms" : "email"));
  async function go(form: HTMLFormElement, by: Channel) {
    const data = new FormData(form);
    // a text has no subject; the email the form offers after a refused text takes the message's first line as one
    const body = String(data.get("msg-body") ?? "");
    const subject = by === "email" ? String(data.get("msg-subject") ?? "").trim() || (body.trim().split("\n")[0] ?? "").slice(0, 200) : "";
    const done = await send((request_id) => sendContactMessage({ contact_id: contactId, channel: by, subject, body, request_id }));
    if (done) form.reset();
  }
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void go(event.currentTarget, channel);
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} onKeyDown={stopEnterSubmit} noValidate className="flex flex-col gap-3">
      <ChannelChoice name="msg-channel" channel={channel} onChange={setChannel} />
      {statusOnly && <p className="meta">{funding ? FUNDING_TEXT_HINT : STATUS_ONLY_HINT}</p>}
      {channel === "email" && <TextField label="Subject" id="msg-subject" autoComplete="off" maxLength={200} error={fieldErrors.subject} />}
      <TextAreaField label="Message" id="msg-body" maxLength={5000} hint="Placeholders such as {{contact.first_name}} are filled in." error={fieldErrors.body} />
      <Button type="submit" disabled={busy} className="w-fit">
        Send
      </Button>
      <Outcome
        id="msg"
        error={error}
        fieldErrors={fieldErrors}
        offer={offer}
        notice={notice}
        status={status}
        busy={busy}
        onEmail={() => {
          setChannel("email");
          if (formRef.current) void go(formRef.current, "email");
        }}
      />
    </form>
  );
}
