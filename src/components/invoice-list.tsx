"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { FileText, Plus } from "lucide-react";
import { InvoiceActions, SendInvoiceForm } from "@/components/invoice-actions";
import { type EditorInvoice, InvoiceEditor } from "@/components/invoice-editor";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { DEMO_WORDS } from "@/lib/demo/words";
import { invoiceStateWords, stateTone } from "@/lib/payments/invoice-list";
import { useSubmit } from "@/components/use-submit";
import { recordPayment, type RepeatPlanRow, type SplitPlanRow, stopRepeating, voidManualPayment } from "@/lib/actions/payments";
import { dollarsText, formatMoney, toCents } from "@/lib/money";
import { localDate } from "@/lib/time";
import { isPaymentProvider, PROVIDER_NAMES, providerActions } from "@/lib/payments/capabilities";

// The contact page's and the deal page's "Invoices" (engine Task 24): each invoice's number, what it is for, its status in words, total,
// due date and what was paid, newest first. "Record a payment" opens the amount still due, cash by default: "Save", and the page refreshes,
// so the invoice shows Paid and the timeline line is there at once. Owners and admins remove a manual payment recorded by mistake.
// "New invoice" makes one on the client's default provider (Manual: a record, no link). For a funding or credit-repair client only members
// with the money power see any of it (EN10): the others get "—". A credit-repair client gets no invoice while credit repair is on hold.
// Task 34a: a new invoice is a draft; each invoice has its actions (InvoiceActions: Send, Change, Copy link, Make a copy, Void, Remove).
// Task 34b: "New invoice" and "Change" open the invoice editor (lines, discount, coupon, taxes; InvoiceEditor); a late fee names its invoice.
// Task 35: an invoice paid in parts lists its payments under it (each recorded or paid on its own); a repeating invoice says how often and
// when the next one is due, with "Stop repeating".
// Task 36: estimates are listed with the invoices, marked Estimate: open ones with their valid-until day, an accepted one with the invoice
// it became, a declined one with the customer's reason; they take no payment. "New estimate" opens the editor as an estimate.

export type InvoicePayment = { id: number; amount_cents: number; refunded_cents: number; method: string | null; status: string; provider: string; paid_at: string | null };
export type InvoiceRecord = {
  id: number;
  number: string | null;
  description: string | null;
  status: string;
  provider: string;
  total_cents: number;
  amount_paid_cents: number;
  due_on: string | null;
  hosted_url?: string | null; // the provider's page where the customer pays (Task 26: Stripe's hosted invoice or payment link)
  provider_number?: string | null; // the provider's own number (EN169)
  kind: string;
  title: string | null;
  terms: string | null;
  sent_at: string | null;
  provider_tried_at: string | null;
  provider_invoice_id: string | null;
  payments: InvoicePayment[];
  // Task 34b: the invoice's money parts (empty lines: an invoice that is one amount)
  lines?: EditorInvoice["lines"];
  discount?: EditorInvoice["discount"];
  coupon?: EditorInvoice["coupon"];
  taxes?: EditorInvoice["taxes"];
  tax_inclusive?: boolean;
  deal_fee_id?: number | null; // a funding fee's invoice: not taxed (review I-4)
  parent_invoice_id?: number | null; // a late fee's invoice: voided, never removed (review I-2)
  split_plan?: SplitPlanRow | null; // Task 35: paid in parts
  repeat_plan?: RepeatPlanRow | null; // Task 35: repeats once sent
  installment_of?: number | null; // Task 35: one payment of that invoice
  installment_seq?: number | null;
  recurring_invoice_id?: number | null; // Task 35: made by a repeating invoice
  expires_on?: string | null; // Task 36: an estimate's last valid day
  decided_at?: string | null; // Task 36: when the customer accepted or declined it
  decline_reason?: string | null; // Task 36: the customer's reason (masked by the database)
  estimate_id?: number | null; // Task 36: the accepted estimate this invoice was made from
  deposit?: boolean; // Task 101: a deposit taken as its own invoice
};
// Task 35: a repeating invoice's rule, as the list shows it
export type RecurringRecord = {
  id: number;
  source_invoice_id: number | null;
  active: boolean;
  frequency: string;
  interval: number;
  next_issue_on: string;
};
const UNITS: Record<string, [string, string]> = { weekly: ["week", "weeks"], monthly: ["month", "months"], yearly: ["year", "years"], every_n_days: ["day", "days"] };
const everyWords = (rule: RecurringRecord) => {
  const [one, many] = UNITS[rule.frequency] ?? ["time", "times"];
  return rule.interval === 1 ? `every ${one}` : `every ${rule.interval} ${many}`;
};

const forEditor = (i: InvoiceRecord): EditorInvoice => ({
  id: i.id,
  number: i.number ?? "Invoice",
  lines: i.lines ?? [],
  description: i.description,
  total_cents: i.total_cents,
  discount: i.discount ?? null,
  coupon: i.coupon ?? null,
  taxes: i.taxes ?? [],
  tax_inclusive: i.tax_inclusive ?? false,
  due_on: i.due_on,
  title: i.title,
  terms: i.terms,
  fee: !!i.deal_fee_id,
  split_plan: i.split_plan ?? null,
  repeat_plan: i.repeat_plan ?? null,
  one_payment: !!i.parent_invoice_id || !!i.recurring_invoice_id,
  kind: i.kind === "estimate" ? "estimate" : "invoice",
  expires_on: i.expires_on ?? null,
  deposit: i.deposit === true,
});

// Task 36: an estimate's state in words (a void one was withdrawn)
const ESTIMATE_WORDS: Record<string, string> = { draft: "Draft", open: "Open", accepted: "Accepted", declined: "Declined", expired: "Expired", void: "Withdrawn" };

const METHOD_WORDS: Record<string, string> = { cash: "cash", check: "check", other: "another way", card: "card", ach: "bank transfer", wallet: "wallet", financing: "financing" };
const OPEN = new Set(["draft", "open", "partially_paid"]);
const day = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
const dueWords = (dueOn: string) => day.format(new Date(`${dueOn}T00:00:00Z`));

export function InvoiceList(props: {
  clientId: number;
  contactId: number | null; // a deal with no contact: nobody to bill
  contactName: string; // the contact's name, in the invoice editor's heading (Task 92-5)
  opportunityId: number | null;
  timeZone: string;
  invoices: InvoiceRecord[];
  recurring?: RecurringRecord[]; // Task 35: the repeating invoices these invoices belong to
  canSee: boolean; // EN10: false for a funding or credit-repair client's member without the money power
  billingHold: boolean; // a credit-repair client (EN7)
  admin: boolean;
  hasPhone: boolean; // the contact's: an invoice can be sent by text too
  statusOnly: boolean; // a funding or credit-repair client: its contacts' texts are status updates only
  demo?: boolean; // DS-9 (C541): a typed demo client's contact or deal: nothing new to send, no invoice's Send, and the reason in its place
}) {
  const { invoices, timeZone } = props;
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [notice, setNotice] = useState("");
  const [paying, setPaying] = useState<number | null>(null);
  // the invoice whose send form is open, and the control that opened it (focus goes back there on Cancel)
  const [sending, setSending] = useState<{ id: number; opener: HTMLElement } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // the invoice editor: open for a new invoice (no invoice) or a draft's Change; focus goes back to what opened it
  const [editing, setEditing] = useState<{ invoice?: InvoiceRecord; startAs?: "invoice" | "estimate"; opener: HTMLElement | null } | null>(null);
  // M1 (WCAG 2.4.3): where focus goes when the payment form closes: the invoice's "Record a payment" button while it still shows (Cancel,
  // or a part payment), else the notice that says what was recorded
  const refocus = useRef<number | "notice" | null>(null);
  const buttons = useRef(new Map<number, HTMLElement>());
  const noticeRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const target = refocus.current;
    if (target === null) return;
    refocus.current = null;
    (target === "notice" ? noticeRef.current : buttons.current.get(target))?.focus();
  });
  const today = localDate(new Date(), timeZone);
  const paidOn = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", year: "numeric" }).format(new Date(iso));

  if (!props.canSee)
    return (
      <p className="text-sm">
        <span aria-hidden="true">—</span>
        <span className="sr-only">Not shown.</span> <span className="meta">Only owners, admins and staff with the money permission see this client&apos;s invoices.</span>
      </p>
    );

  async function remove(invoice: InvoiceRecord, payment: InvoicePayment) {
    if (!window.confirm(`Remove the ${formatMoney(payment.amount_cents)} payment on ${invoice.number ?? "this invoice"}? Use this only for a payment recorded by mistake.`)) return;
    setNotice("");
    if (await submit(() => voidManualPayment({ payment_id: payment.id }))) {
      refocus.current = "notice"; // Task 24 review (EN160c): the Remove button is gone, so focus goes to what happened (WCAG 2.4.3)
      setNotice(`${invoice.number ?? "Invoice"}: the ${formatMoney(payment.amount_cents)} payment was removed.`);
      router.refresh();
    }
  }
  async function stop(rule: RecurringRecord, name: string) {
    if (!window.confirm(`Stop repeating ${name}? No more invoices are made from it; the ones already made stay as they are.`)) return;
    setNotice("");
    if (await submit(() => stopRepeating({ recurring_id: rule.id }))) {
      refocus.current = "notice";
      setNotice(`${name} no longer repeats.`);
      router.refresh();
    }
  }
  // Task 35: an installment shows under its invoice when the list has it, else on its own
  const partsOf = (id: number) => invoices.filter((x) => x.installment_of === id).sort((a, b) => (a.installment_seq ?? 0) - (b.installment_seq ?? 0));
  const shown = invoices.filter((x) => !x.installment_of || !invoices.some((p) => p.id === x.installment_of));
  const said = (words: string, focus?: "notice") => {
    setActionError(null);
    if (focus) refocus.current = "notice";
    setNotice(words);
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {invoices.length === 0 && <p className="meta">No invoices yet.</p>}
      {invoices.length > 0 && (
        <ul aria-label={invoices.some((x) => x.kind === "estimate") ? "Invoices and estimates" : "Invoices"} className="flex flex-col divide-y text-sm">
          {shown.map((invoice) => {
            const name = invoice.number ?? "Invoice";
            const due = invoice.total_cents - invoice.amount_paid_cents;
            const counted = invoice.payments.filter((p) => p.status !== "failed" && p.status !== "pending");
            const parts = partsOf(invoice.id);
            const rule = props.recurring?.find((r) => r.source_invoice_id === invoice.id || r.id === invoice.recurring_invoice_id);
            const isEstimate = invoice.kind === "estimate";
            const made = isEstimate ? invoices.find((x) => x.estimate_id === invoice.id) : undefined;
            // an open estimate past its valid-until day (the client's today) has expired, though the hourly sweep may not have marked it yet
            const status = isEstimate && invoice.status === "open" && invoice.expires_on && invoice.expires_on < today ? "expired" : invoice.status;
            // one word per state, the same as Payments says it ("Due", "Overdue", "Partly paid"; 98-2 review I-4)
            // a manual payment recorded by mistake is removed from the invoice's ⋮ (owners and admins)
            const removable = props.admin ? counted.filter((p) => p.provider === "manual" && p.status === "succeeded") : [];
            const words = isEstimate ? (ESTIMATE_WORDS[status] ?? status) : invoiceStateWords(invoice, today);
            return (
              <li key={invoice.id} className="flex flex-col gap-1 py-2 [overflow-wrap:anywhere]">
                {isEstimate && (
                  <span className="inline-flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground">
                    <FileText aria-hidden="true" className="size-3.5" />
                    Estimate
                  </span>
                )}
                <span className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0 pt-0.5 font-medium">
                    {name}
                    {invoice.description ? ` · ${invoice.description}` : ""}
                  </span>
                  {/* Task 98-2b (S4): the state as a coloured chip with its words; then its one action and ⋮, on this line (98-2 review M-7) */}
                  <span className="flex shrink-0 items-center gap-1.5">
                    <Chip dot tone={stateTone(words)}>{words}</Chip>
                    <InvoiceActions
                      record={
                        !isEstimate && OPEN.has(invoice.status) && parts.length === 0 && !invoice.split_plan && providerActions(invoice.provider).includes("record") && paying !== invoice.id
                          ? {
                              open: () => (setNotice(""), setPaying(invoice.id)),
                              register: (element) => void (element ? buttons.current.set(invoice.id, element) : buttons.current.delete(invoice.id)),
                            }
                          : null
                      }
                      invoice={{ ...invoice, number: name, status, extendable: isEstimate && invoice.status === "open" }}
                      sending={sending?.id === invoice.id}
                      onSend={props.demo ? null : (opener) => (setNotice(""), setSending({ id: invoice.id, opener }))}
                      removals={removable.map((p) => ({ id: p.id, label: `Remove the ${formatMoney(p.amount_cents)} payment`, name: `Remove the ${formatMoney(p.amount_cents)} payment on ${name}` }))}
                      onRemove={(id) => {
                        const payment = invoice.payments.find((p) => p.id === id);
                        if (payment) void remove(invoice, payment);
                      }}
                      onChange={(opener) => (setNotice(""), setEditing({ invoice, opener }))}
                      admin={props.admin}
                      busy={busy}
                      onDone={said}
                      onError={(words) => (setNotice(""), setActionError(words))}
                    />
                  </span>
                </span>
                {isEstimate ? (
                  <>
                    <span className="meta">
                      {invoice.decided_at ? `${words} ${paidOn(invoice.decided_at)} · ` : ""}
                      {formatMoney(invoice.total_cents)}
                      {(status === "draft" || status === "open" || status === "expired") && invoice.expires_on ? ` · valid until ${dueWords(invoice.expires_on)}` : ""}
                      {invoice.split_plan ? ` · ${invoice.split_plan.deposit_bp ? `a ${invoice.split_plan.deposit_bp / 100}% deposit, then ` : ""}${invoice.split_plan.count} payments` : ""}
                      {made ? ` · became invoice ${made.number ?? ""}` : ""}
                    </span>
                    {invoice.status === "declined" && invoice.decline_reason && (
                      <span className="w-fit max-w-prose rounded-md bg-muted px-2.5 py-1.5 text-sm">Their reason: “{invoice.decline_reason}”</span>
                    )}
                  </>
                ) : (
                <span className="meta">
                  {formatMoney(invoice.total_cents)}
                  {invoice.due_on ? ` · due ${dueWords(invoice.due_on)}` : parts.length ? ` · in ${parts.length} payments` : ""} · paid {formatMoney(invoice.amount_paid_cents)}
                  {isPaymentProvider(invoice.provider) && invoice.provider !== "manual" ? ` · ${PROVIDER_NAMES[invoice.provider]}` : ""}
                  {invoice.provider_number ? ` ${invoice.provider_number}` : ""}
                </span>
                )}
                {invoice.hosted_url?.startsWith("https://") && OPEN.has(invoice.status) && (
                  <a href={invoice.hosted_url} target="_blank" rel="noopener noreferrer" className="w-fit text-sm underline underline-offset-2">
                    Pay link for {name}
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                )}
                {rule && (
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="meta">
                      {rule.active ? `Repeats ${everyWords(rule)} · next due ${dueWords(rule.next_issue_on)}` : `Repeated ${everyWords(rule)} · stopped`}
                    </span>
                    {rule.active && rule.source_invoice_id === invoice.id && (
                      <Button type="button" variant="outline" size="sm" disabled={busy} aria-label={`Stop repeating ${name}`} onClick={() => stop(rule, name)}>
                        Stop repeating
                      </Button>
                    )}
                  </span>
                )}
                {parts.length > 0 && (
                  <ul aria-label={`The payments of ${name}`} className="flex flex-col gap-2 border-l-2 pl-3">
                    {parts.map((part) => {
                      const partName = part.number ?? "Payment";
                      const left = part.total_cents - part.amount_paid_cents;
                      const label = (part.description ?? partName).replace(/ on \S+$/, "");
                      return (
                        <li key={part.id} className="flex flex-col gap-1">
                          <span>
                            {label} · {partName}
                          </span>
                          <span className="meta">
                            {invoiceStateWords(part, today)} · {formatMoney(part.total_cents)}
                            {part.due_on ? ` · due ${dueWords(part.due_on)}` : ""} · paid {formatMoney(part.amount_paid_cents)}
                          </span>
                          {part.hosted_url?.startsWith("https://") && OPEN.has(part.status) && part.status !== "draft" && (
                            <a href={part.hosted_url} target="_blank" rel="noopener noreferrer" className="w-fit text-sm underline underline-offset-2">
                              Pay link for {partName}
                              <span className="sr-only"> (opens in a new tab)</span>
                            </a>
                          )}
                          {OPEN.has(part.status) && part.status !== "draft" && providerActions(part.provider).includes("record") && paying !== part.id && (
                            <span>
                              <Button type="button" variant="outline" size="sm" disabled={busy} aria-label={`Record a payment on ${partName}`}
                                ref={(element: HTMLButtonElement | null) => void (element ? buttons.current.set(part.id, element) : buttons.current.delete(part.id))}
                                onClick={() => (setNotice(""), setPaying(part.id))}
                              >
                                Record a payment
                              </Button>
                            </span>
                          )}
                          {paying === part.id && (
                            <PaymentForm
                              invoice={part}
                              due={left}
                              onDone={(cents) => {
                                setPaying(null);
                                refocus.current = cents < left ? part.id : "notice";
                                setNotice(`${partName}: ${formatMoney(cents)} recorded.`);
                                router.refresh();
                              }}
                              onCancel={() => {
                                setPaying(null);
                                refocus.current = part.id;
                              }}
                            />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {counted.length > 0 && (
                  <ul aria-label={`Payments on ${name}`} className="flex flex-col gap-1">
                    {counted.map((payment) => (
                      <li key={payment.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="meta">
                          {formatMoney(payment.amount_cents)}
                          {payment.method ? ` by ${METHOD_WORDS[payment.method] ?? payment.method}` : ""}
                          {payment.paid_at ? ` on ${paidOn(payment.paid_at)}` : ""}
                          {payment.refunded_cents > 0 ? `, ${formatMoney(payment.refunded_cents)} refunded` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {sending?.id === invoice.id && (
                  <SendInvoiceForm
                    invoice={{ ...invoice, number: name, status }}
                    hasPhone={props.hasPhone}
                    statusOnly={props.statusOnly}
                    onCancel={() => {
                      const opener = sending.opener;
                      setSending(null);
                      queueMicrotask(() => opener.focus());
                    }}
                    onSent={(words) => (setSending(null), said(words, "notice"))}
                  />
                )}
                {paying === invoice.id && (
                  <PaymentForm
                    invoice={invoice}
                    due={due}
                    onDone={(cents) => {
                      setPaying(null);
                      refocus.current = cents < due ? invoice.id : "notice";
                      setNotice(`${name}: ${formatMoney(cents)} recorded.`);
                      router.refresh();
                    }}
                    onCancel={() => {
                      setPaying(null);
                      refocus.current = invoice.id;
                    }}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      <FormError id="invoice-list-error" message={error ?? actionError} />
      <p ref={noticeRef} tabIndex={-1} aria-live="polite" className="text-sm empty:sr-only">
        {notice}
      </p>
      {props.billingHold ? (
        <p className="meta">Credit repair billing is not available yet.</p>
      ) : props.demo ? (
        <p className="meta">{DEMO_WORDS.noLive}</p>
      ) : props.contactId === null ? (
        <p className="meta">Add a contact to this deal to make an invoice.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="w-fit" disabled={busy} onClick={(e) => (setNotice(""), setEditing({ opener: e.currentTarget }))}>
            <Plus aria-hidden="true" />
            New invoice
          </Button>
          <Button type="button" variant="outline" className="w-fit" disabled={busy} onClick={(e) => (setNotice(""), setEditing({ startAs: "estimate", opener: e.currentTarget }))}>
            <Plus aria-hidden="true" />
            New estimate
          </Button>
        </div>
      )}
      {editing && props.contactId !== null && (
        <InvoiceEditor
          clientId={props.clientId}
          contactId={props.contactId}
          contactName={props.contactName}
          opportunityId={props.opportunityId}
          hasPhone={props.hasPhone}
          statusOnly={props.statusOnly}
          invoice={editing.invoice ? forEditor(editing.invoice) : undefined}
          startAs={editing.startAs}
          demo={props.demo}
          onClose={(words) => {
            const opener = editing.opener;
            setEditing(null);
            if (words) {
              said(words, "notice");
              router.refresh();
            } else queueMicrotask(() => opener?.focus());
          }}
        />
      )}
    </div>
  );
}

// Cash by default, the amount still due filled in: typing an amount and "Save" records it.
function PaymentForm({ invoice, due, onDone, onCancel }: { invoice: InvoiceRecord; due: number; onDone: (cents: number) => void; onCancel: () => void }) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const p = `pay-${invoice.id}-`;
  const amountRef = useRef<HTMLInputElement>(null);
  useEffect(() => amountRef.current?.focus(), []); // M1: the form opens on the amount
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const amount = String(data.get(`${p}amount`) ?? "");
    const saved = await submit(() =>
      recordPayment({ invoice_id: invoice.id, amount, method: String(data.get(`${p}method`)) as "cash" | "check" | "other", note: String(data.get(`${p}note`) ?? "") }),
    );
    if (saved) onDone(toCents(amount.trim().replace(/^\$/, "").replaceAll(",", "")) ?? 0);
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3 rounded-md border p-3">
      <TextField ref={amountRef} label="Amount paid" id={`${p}amount`} name={`${p}amount`} inputMode="decimal" autoComplete="off" defaultValue={due > 0 ? dollarsText(due) : ""} error={fieldErrors.amount} />
      <SelectField label="Paid by" id={`${p}method`} name={`${p}method`} defaultValue="cash" error={fieldErrors.method}>
        <option value="cash">Cash</option>
        <option value="check">Check</option>
        <option value="other">Another way</option>
      </SelectField>
      <TextField label="Note (optional)" id={`${p}note`} name={`${p}note`} autoComplete="off" maxLength={500} error={fieldErrors.note} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          Save
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <FormError id={`${p}error`} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
    </form>
  );
}
