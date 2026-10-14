"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, type RefObject, useEffect, useRef, useState } from "react";
import { FormError, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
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

function useOneOff() {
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
    if (!emailInstead) request.current = crypto.randomUUID();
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
  return { ...form, offer, notice, status, send };
}

function ChannelChoice({ name, channel, onChange }: { name: string; channel: Channel; onChange: (channel: Channel) => void }) {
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
const STATUS_ONLY_HINT = "Texts to this client's contacts are status updates only. Send offers by email.";

function Outcome({ id, error, fieldErrors, offer, notice, status, busy, onEmail }: OutcomeProps) {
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

export function RequestPaymentForm({ contactId, hasPhone, statusOnly }: { contactId: number; hasPhone: boolean; statusOnly: boolean }) {
  const { formRef, busy, error, fieldErrors, offer, notice, status, send } = useOneOff();
  const [channel, setChannel] = useState<Channel>(hasPhone ? "sms" : "email");
  async function go(form: HTMLFormElement, by: Channel) {
    const data = new FormData(form);
    const done = await send((request_id) =>
      requestPayment({ contact_id: contactId, amount: String(data.get("pay-amount") ?? ""), description: String(data.get("pay-description") ?? ""), channel: by, request_id }),
    );
    if (done) form.reset();
  }
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void go(event.currentTarget, channel);
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <TextField label="Amount" id="pay-amount" inputMode="decimal" autoComplete="off" error={fieldErrors.amount} />
      <TextField label="What it is for" id="pay-description" autoComplete="off" maxLength={200} error={fieldErrors.description} />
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

export function SendMessageForm({ contactId, hasPhone, statusOnly }: { contactId: number; hasPhone: boolean; statusOnly: boolean }) {
  const { formRef, busy, error, fieldErrors, offer, notice, status, send } = useOneOff();
  const [channel, setChannel] = useState<Channel>(hasPhone ? "sms" : "email");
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
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <ChannelChoice name="msg-channel" channel={channel} onChange={setChannel} />
      {statusOnly && <p className="meta">{STATUS_ONLY_HINT}</p>}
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
