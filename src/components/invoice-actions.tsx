"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { ChannelChoice, Outcome, STATUS_ONLY_HINT, useOneOff } from "@/components/request-payment";
import { EllipsisVertical } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { dayWords } from "@/components/invoice-plan";
import { copyInvoice, estimateLink, extendEstimate, invoiceLink, markInvoiceSent, removeDraftInvoice, renewLink, sendEstimate, sendInvoice, voidInvoice } from "@/lib/actions/payments";
import type { ActionResult } from "@/lib/actions/result";

// What a member does with one invoice (engine Task 34a, ghl-gaps #5): Send (a draft: made at the default provider when it hosts invoices,
// then sent with its /i/ link by email or text through the sending rules) and Send again (the same link); Mark as sent (a Manual draft
// handed over another way, owners and admins, review M5); Change a draft nothing was sent (Task 34b: in the invoice editor)
// for; Copy link (a sent invoice's /i/ link); Make a copy (a new draft); Void an unpaid one; Remove a draft (owners and admins). Each
// result is said in the list's live notice; focus goes to the notice when the button that had it is gone (WCAG 2.4.3).
// Task 36: an estimate has Send (its /e/ link, where the customer accepts or declines it) and Send again while open, Change while a draft,
// Copy link once sent, Withdraw (its link then says so, and its follow-up ends) and Remove a draft; no payment.
// Task 92-5 (C97): an estimate is copied like an invoice (into a new draft estimate; the next action of an expired or declined one), and an
// open one is extended (valid for the client's default days more; the next action once its day passed).
// Task SEC-1: Make a new link (owners and admins, once sent): the customer's link stops at once and the new one is copied.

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
  extendable?: boolean; // Task 92-5: an estimate still open in the database (shown Expired once its day passed, before the hourly sweep)
};

type Props = {
  invoice: ActionInvoice;
  admin: boolean;
  busy: boolean;
  // 98-2 review M-7: the send form is drawn by the list under the invoice (these buttons sit on its name line): Send opens it there
  sending: boolean;
  onSend: ((opener: HTMLElement) => void) | null; // null: no Send (DS-9: a typed demo client's invoice)
  // a recorded payment's Remove (owners and admins, manual payments), in this ⋮ with its confirm, not a button on the payment's line
  removals?: { id: number; label: string; name: string }[];
  onRemove?: (paymentId: number) => void;
  onDone: (words: string, focus?: "notice") => void;
  onError: (words: string) => void;
  onChange: (opener: HTMLButtonElement) => void; // Task 34b: Change opens the invoice editor
  // Task 98-2b: "Record a payment" when it is offered: `open` shows the list's payment form, `register` is the control focus returns to
  record?: { open: (opener: HTMLElement) => void; register: (element: HTMLElement | null) => void } | null;
};

const OPEN = new Set(["open", "partially_paid"]);

export function InvoiceActions({ invoice, admin, busy, sending, onSend, removals = [], onRemove, onDone, onError, onChange, record }: Props) {
  const router = useRouter();
  const [working, setWorking] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const handoff = useRef(false);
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

  async function copyLink(renew = false) {
    if (renew && !window.confirm(`Make a new link for ${name}? The link the customer has stops working at once, and the new one is copied for you to send.`)) return;
    setWorking(true);
    try {
      const result = await (renew ? renewLink : isEstimate ? estimateLink : invoiceLink)({ invoice_id: invoice.id });
      if (!result.ok) onError(result.error);
      else {
        const copied = await navigator.clipboard?.writeText(result.data.link).then(() => true, () => false);
        const which = renew ? "new link" : "customer's link";
        onDone(copied ? `${name}: the ${which} is copied.` : `${name}: the ${which} is ${result.data.link}`);
      }
    } catch {
      onError("Could not reach the server. Check your connection and try again.");
    }
    setWorking(false);
  }

  const disabled = busy || working;

  // Task 98-2b (audit S5): one action shows, the one this invoice needs next (Send a draft, Record a payment on an open invoice, else Send
  // again); every other action waits in the invoice's ⋮ menu. Each keeps its own words and its name with the invoice's number.
  type Key = "send" | "record" | "change" | "copy-link" | "new-link" | "mark-sent" | "copy" | "extend" | "withdraw" | "void" | "remove";
  type Act = { key: Key; label: string; name: string; destructive?: boolean };
  const acts: Act[] = [];
  const sendable = onSend !== null && (isInvoice || (isEstimate && invoice.status !== "partially_paid")) && !part && (draft || OPEN.has(invoice.status)) && !sending;
  if (sendable) acts.push({ key: "send", label: draft ? "Send" : "Send again", name: `${draft ? "Send" : "Send again"} ${name}` });
  if (record) acts.push({ key: "record", label: "Record a payment", name: `Record a payment on ${name}` });
  if (editable) acts.push({ key: "change", label: "Change", name: `Change ${name}` });
  if ((isInvoice || isEstimate) && invoice.sent_at && invoice.status !== "void") acts.push({ key: "copy-link", label: "Copy link", name: `Copy link to ${name}` });
  if (admin && (isInvoice || isEstimate) && invoice.sent_at && invoice.status !== "void" && invoice.status !== "draft")
    acts.push({ key: "new-link", label: "Make a new link", name: `Make a new link to ${name}`, destructive: true });
  // review M5: a Manual draft handed over another way opens with no message (owners and admins)
  if (admin && isInvoice && editable && invoice.provider === "manual") acts.push({ key: "mark-sent", label: "Mark as sent", name: `Mark as sent: ${name}` });
  if ((isInvoice || isEstimate) && !part) acts.push({ key: "copy", label: "Make a copy", name: `Make a copy of ${name}` });
  if (isEstimate && invoice.extendable) acts.push({ key: "extend", label: "Extend", name: `Extend ${name}` });
  if (unpaid && isEstimate) acts.push({ key: "withdraw", label: "Withdraw", name: `Withdraw ${name}`, destructive: true });
  if (unpaid && !isEstimate) acts.push({ key: "void", label: "Void", name: `Void ${name}`, destructive: true });
  if (admin && draft && !part && !invoice.parent_invoice_id) acts.push({ key: "remove", label: "Remove", name: `Remove the draft ${name}`, destructive: true });

  // what each action does; `from` is the control it was chosen with (the button, or ⋮), where its form gives focus back
  function run(key: Key, from: HTMLElement) {
    if (key === "send") onSend?.(from);
    else if (key === "record") record?.open(from);
    else if (key === "change") onChange(from as HTMLButtonElement);
    else if (key === "copy-link") void copyLink();
    else if (key === "new-link") void copyLink(true);
    else if (key === "mark-sent") void act(() => markInvoiceSent({ invoice_id: invoice.id }), () => `${name} is marked as sent. No message went to the customer.`);
    else if (key === "copy") void act(() => copyInvoice({ invoice_id: invoice.id }), (data) => `${data.number} was made as a draft from ${name}.`);
    else if (key === "extend") void act(() => extendEstimate({ invoice_id: invoice.id }), (data) => `${name} is now valid until ${dayWords(data.expires_on)}.`);
    else if (key === "withdraw")
      void act(() => voidInvoice({ invoice_id: invoice.id }), () => `${name} is withdrawn.`, `Withdraw ${name}? Its link then says it was withdrawn, so the customer can no longer accept it, and its follow-up stops.`);
    else if (key === "void") void act(() => voidInvoice({ invoice_id: invoice.id }), () => `${name} is void.`, `Void ${name}? The customer can no longer pay it, and reminders about it stop.`);
    else void act(() => removeDraftInvoice({ invoice_id: invoice.id }), () => `The draft ${name} was removed.`, `Remove the draft ${name}? Its number is not used again.`);
  }
  // a menu item hands focus on: to the form it opens (Send, Change, a payment), or to ⋮ before a confirm and its notice (WCAG 2.4.3). The
  // menu itself never moves focus as it closes, so it cannot take it back from the notice once the action is done.
  function pick(key: Key) {
    const opens = key === "send" || key === "change" || key === "record";
    handoff.current = true;
    if (!opens) trigger.current?.focus();
    if (trigger.current) run(key, trigger.current);
  }
  // a payment's Remove: focus waits on ⋮ through its confirm, then goes to the list's notice
  function pickRemoval(id: number) {
    handoff.current = true;
    trigger.current?.focus();
    onRemove?.(id);
  }
  const next = draft ? "send" : isEstimate && invoice.status === "expired" ? (invoice.extendable ? "extend" : "copy") : isEstimate && invoice.status === "declined" ? "copy" : "record";
  const first = acts.find((a) => a.key === next) ?? acts.find((a) => a.key === "send");
  const rest = acts.filter((a) => a !== first);
  const destructive = rest.some((a) => a.destructive) || removals.length > 0;

  return (
      <div className="flex flex-wrap items-center gap-1.5">
        {first && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            aria-label={first.name}
            ref={first.key === "record" ? record?.register : undefined}
            onClick={(e) => run(first.key, e.currentTarget)}
          >
            {first.label}
          </Button>
        )}
        {(rest.length > 0 || removals.length > 0) && (
          <DropdownMenu>
            <DropdownMenuTrigger
              ref={(el: HTMLButtonElement | null) => {
                trigger.current = el;
                if (first?.key !== "record") record?.register(el); // a payment form opened from here gives focus back to ⋮
              }}
              disabled={disabled}
              aria-label={`Actions for ${name}`}
              title={`Actions for ${name}`}
              className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
            >
              <EllipsisVertical aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-52 max-w-(--available-width)"
              finalFocus={() => {
                const keep = !handoff.current;
                handoff.current = false;
                return keep;
              }}
            >
              <DropdownMenuGroup>
                {rest.filter((a) => !a.destructive).map((a) => (
                  <DropdownMenuItem key={a.key} aria-label={a.name} onClick={() => pick(a.key)}>
                    {a.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
              {destructive && rest.some((a) => !a.destructive) && <DropdownMenuSeparator />}
              {rest.filter((a) => a.destructive).map((a) => (
                <DropdownMenuItem key={a.key} variant="destructive" aria-label={a.name} onClick={() => pick(a.key)}>
                  {a.label}
                </DropdownMenuItem>
              ))}
              {removals.map((r) => (
                <DropdownMenuItem key={`payment-${r.id}`} variant="destructive" aria-label={r.name} onClick={() => pickRemoval(r.id)}>
                  {r.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
  );
}

// Email by default (a text only when the contact has a phone); a text the rules refuse offers the email in one click. Drawn by the list under
// its invoice (98-2 review M-7).
export function SendInvoiceForm({ invoice, hasPhone, statusOnly, onCancel, onSent }: { invoice: ActionInvoice; hasPhone: boolean; statusOnly: boolean; onCancel: () => void; onSent: (words: string) => void }) {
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
