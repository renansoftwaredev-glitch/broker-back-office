"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { ChannelChoice, Outcome, STATUS_ONLY_HINT, useOneOff } from "@/components/request-payment";
import { Button } from "@/components/ui/button";
import { copyInvoice, estimateLink, invoiceLink, markInvoiceSent, removeDraftInvoice, sendEstimate, sendInvoice, voidInvoice } from "@/lib/actions/payments";
import type { ActionResult } from "@/lib/actions/result";

// What a member does with one invoice (engine Task 34a, ghl-gaps #5): Send (a draft: made at the default provider when it hosts invoices,
// then sent with its /i/ link by email or text through the sending rules) and Send again (the same link); Mark as sent (a Manual draft
// handed over another way, owners and admins, review M5); Change a draft nothing was sent (Task 34b: in the invoice editor)
// for; Copy link (a sent invoice's /i/ link); Make a copy (a new draft); Void an unpaid one; Remove a draft (owners and admins). Each
// result is said in the list's live notice; focus goes to the notice when the button that had it is gone (WCAG 2.4.3).
// Task 36: an estimate has Send (its /e/ link, where the customer accepts or declines it) and Send again while open, Change while a draft,
// Copy link once sent, Withdraw (its link then says so, and its follow-up ends) and Remove a draft; no copy, no payment.

export type ActionInvoice = {
  id: number;
  number: string;
  kind: string;
  status: string;
  provider: string;
  description: string | null;
  title: string | null;
  terms: string | null;
  total_cents: number;
  amount_paid_cents: number;
  due_on: string | null;
  sent_at: string | null;
  provider_tried_at: string | null;
  provider_invoice_id: string | null;
  parent_invoice_id?: number | null; // a late fee: voided, never removed (Task 34b review I-2)
  split_plan?: unknown; // Task 35: paid in parts
  repeat_plan?: unknown; // Task 35: repeats once sent
  installment_of?: number | null; // Task 35: one payment of an invoice paid in parts: sent, changed and voided with that invoice
};

type Props = {
  invoice: ActionInvoice;
  admin: boolean;
  hasPhone: boolean;
  statusOnly: boolean;
  busy: boolean;
  onDone: (words: string, focus?: "notice") => void;
  onError: (words: string) => void;
  onChange: (opener: HTMLButtonElement) => void; // Task 34b: Change opens the invoice editor
};

const OPEN = new Set(["open", "partially_paid"]);

export function InvoiceActions({ invoice, admin, hasPhone, statusOnly, busy, onDone, onError, onChange }: Props) {
  const router = useRouter();
  const [panel, setPanel] = useState<"send" | null>(null);
  const [working, setWorking] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const name = invoice.number;
  const isInvoice = invoice.kind === "invoice";
  const isEstimate = invoice.kind === "estimate"; // Task 36
  const draft = invoice.status === "draft";
  const part = !!invoice.installment_of; // Task 35
  const editable = draft && !part && !invoice.provider_tried_at && !invoice.provider_invoice_id;
  const unpaid = !part && invoice.amount_paid_cents === 0 && (draft || invoice.status === "open");

  async function act<T>(run: () => Promise<ActionResult<T>>, words: (data: T) => string, confirmWords?: string) {
    if (confirmWords && !window.confirm(confirmWords)) return;
    setWorking(true);
    try {
      const result = await run();
      if (result.ok) {
        onDone(words(result.data), "notice");
        router.refresh();
      } else onError(result.error);
    } catch {
      onError("Could not reach the server. Check your connection and try again.");
    }
    setWorking(false);
  }

  async function copyLink() {
    setWorking(true);
    try {
      const result = await (isEstimate ? estimateLink : invoiceLink)({ invoice_id: invoice.id });
      if (!result.ok) onError(result.error);
      else {
        const copied = await navigator.clipboard?.writeText(result.data.link).then(() => true, () => false);
        onDone(copied ? `${name}: the customer's link is copied.` : `${name}: the customer's link is ${result.data.link}`);
      }
    } catch {
      onError("Could not reach the server. Check your connection and try again.");
    }
    setWorking(false);
  }

  const disabled = busy || working;
  const open = (which: "send", button: HTMLButtonElement) => {
    opener.current = button;
    setPanel(which);
  };
  const close = () => {
    setPanel(null);
    queueMicrotask(() => opener.current?.focus());
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {(isInvoice || (isEstimate && invoice.status !== "partially_paid")) && !part && (draft || OPEN.has(invoice.status)) && panel !== "send" && (
          <Button type="button" variant="outline" size="sm" disabled={disabled} aria-label={`${draft ? "Send" : "Send again"} ${name}`} onClick={(e) => open("send", e.currentTarget)}>
            {draft ? "Send" : "Send again"}
          </Button>
        )}
        {editable && (
          <Button type="button" variant="outline" size="sm" disabled={disabled} aria-label={`Change ${name}`} onClick={(e) => onChange(e.currentTarget)}>
            Change
          </Button>
        )}
        {(isInvoice || isEstimate) && invoice.sent_at && invoice.status !== "void" && (
          <Button type="button" variant="outline" size="sm" disabled={disabled} aria-label={`Copy link to ${name}`} onClick={copyLink}>
            Copy link
          </Button>
        )}
        {/* review M5: a Manual draft handed over another way opens with no message (owners and admins) */}
        {admin && isInvoice && editable && invoice.provider === "manual" && (
          <Button type="button" variant="outline" size="sm" disabled={disabled} aria-label={`Mark as sent: ${name}`}
            onClick={() => act(() => markInvoiceSent({ invoice_id: invoice.id }), () => `${name} is marked as sent. No message went to the customer.`)}
          >
            Mark as sent
          </Button>
        )}
        {isInvoice && !part && (
          <Button type="button" variant="outline" size="sm" disabled={disabled} aria-label={`Make a copy of ${name}`}
            onClick={() => act(() => copyInvoice({ invoice_id: invoice.id }), (data) => `${data.number} was made as a draft from ${name}.`)}
          >
            Make a copy
          </Button>
        )}
        {unpaid && isEstimate && (
          <Button type="button" variant="outline" size="sm" disabled={disabled} aria-label={`Withdraw ${name}`}
            onClick={() =>
              act(() => voidInvoice({ invoice_id: invoice.id }), () => `${name} is withdrawn.`, `Withdraw ${name}? Its link then says it was withdrawn, so the customer can no longer accept it, and its follow-up stops.`)
            }
          >
            Withdraw
          </Button>
        )}
        {unpaid && !isEstimate && (
          <Button type="button" variant="outline" size="sm" disabled={disabled} aria-label={`Void ${name}`}
            onClick={() =>
              act(() => voidInvoice({ invoice_id: invoice.id }), () => `${name} is void.`, `Void ${name}? The customer can no longer pay it, and reminders about it stop.`)
            }
          >
            Void
          </Button>
        )}
        {admin && draft && !part && !invoice.parent_invoice_id && (
          <Button type="button" variant="outline" size="sm" disabled={disabled} aria-label={`Remove the draft ${name}`}
            onClick={() => act(() => removeDraftInvoice({ invoice_id: invoice.id }), () => `The draft ${name} was removed.`, `Remove the draft ${name}? Its number is not used again.`)}
          >
            Remove
          </Button>
        )}
      </div>
      {panel === "send" && <SendInvoiceForm invoice={invoice} hasPhone={hasPhone} statusOnly={statusOnly} onCancel={close} onSent={(words) => (setPanel(null), onDone(words, "notice"))} />}
    </div>
  );
}

// Email by default (a text only when the contact has a phone); a text the rules refuse offers the email in one click.
function SendInvoiceForm({ invoice, hasPhone, statusOnly, onCancel, onSent }: { invoice: ActionInvoice; hasPhone: boolean; statusOnly: boolean; onCancel: () => void; onSent: (words: string) => void }) {
  const { formRef, busy, error, fieldErrors, offer, notice, status, send } = useOneOff();
  const [channel, setChannel] = useState<"sms" | "email">("email");
  const p = `send-${invoice.id}`;
  const isEstimate = invoice.kind === "estimate"; // Task 36
  const emailOnly = statusOnly && (isEstimate || !!(invoice.split_plan || invoice.repeat_plan)); // Tasks 35, 36: the funding offer policy, never by text
  // the form opens on its first choice (the checked channel), else on Send (WCAG 2.4.3)
  useEffect(() => formRef.current?.querySelector<HTMLElement>('input:checked, button[type="submit"]')?.focus(), [formRef]);
  async function go(by: "sms" | "email") {
    if (await send((request_id) => (isEstimate ? sendEstimate : sendInvoice)({ invoice_id: invoice.id, channel: by, request_id }))) onSent(`${invoice.number} was sent by ${by === "sms" ? "text" : "email"}.`);
  }
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void go(emailOnly ? "email" : channel);
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3 rounded-md border p-3">
      {hasPhone && !emailOnly ? (
        <ChannelChoice name={`${p}-channel`} channel={channel} onChange={setChannel} />
      ) : (
        <p className="text-sm">{emailOnly && hasPhone ? (isEstimate ? "Sent by email: an estimate of this client goes by email." : "Sent by email: a payment plan of this client goes by email.") : "Sent by email: this contact has no phone number."}</p>
      )}
      {statusOnly && hasPhone && <p className="meta">{STATUS_ONLY_HINT}</p>}
      <p className="meta">
        {isEstimate ? "The message has the estimate's number, total, valid-until day and its link, where the customer accepts or declines it." : "The message has the invoice's number, amount due, due date and its link."}
        {invoice.status === "draft" ? "" : " It is the same link as before."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          Send
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <Outcome id={p} error={error} fieldErrors={fieldErrors} offer={offer} notice={notice} status={status} busy={busy} onEmail={() => (setChannel("email"), void go("email"))} />
    </form>
  );
}
