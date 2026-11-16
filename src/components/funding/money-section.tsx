"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { FocusedError } from "@/components/focused-error";
import { SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { recordClawback, recordCommission, recordReturned, updateFee } from "@/lib/actions/money";
import { invoiceFee } from "@/lib/actions/payments";
import type { ActionResult } from "@/lib/actions/result";
import { dayWords } from "@/lib/funding/lenders";
import { FEE_STATUS_WORDS, FEE_STATUSES, feeTermsWords, MONEY_WORDS, NO_FEE_TEXT, type NoFeeReason, payoutWords, shortWords, varianceWords } from "@/lib/funding/money";
import { dollarsText } from "@/lib/money";
import { usd } from "@/lib/proposals/figure";

export type FeeLine = {
  id: number;
  base_cents: number;
  rate_bp: number | null; // null: an amount (fixed_cents), FX-0
  basis: string; // what base_cents is: funded_amount or net_disbursed
  fixed_cents: number | null;
  amount_cents: number | null;
  status: string;
  invoice_ref: string | null;
  invoiced_on: string | null;
  paid_on: string | null;
  paid_cents: number | null;
  invoice_id?: number | null;
  invoices?: { status: string } | null; // the invoice it bills (Task 34a): a void one can be billed again (EN191)
};
export type CommissionLine = {
  id: number;
  lender: string;
  expected_cents: number | null;
  due_on: string | null;
  late_on: string | null;
  received_cents: number | null;
  received_on: string | null;
  clawback_ends_on: string | null;
  clawed_back_cents: number | null;
  clawed_back_on: string | null;
  clawback_reason: string | null;
  returned_cents: number | null;
  returned_on: string | null;
  fee_reason: string | null;
};
// One clawback or one return (FR53), oldest first.
export type CommissionEvent = { id: number; kind: string; cents: number; on_date: string; reason: string | null };

const NOT_STATED = MONEY_WORDS.notStated;
const money = (cents: number | null) => (cents === null ? NOT_STATED : usd(cents));
const day = (date: string | null) => (date === null ? NOT_STATED : dayWords(date));
const on = (cents: number | null, date: string | null) => (cents === null ? NOT_STATED : `${usd(cents)} on ${day(date)}`);
const eventWords = (e: CommissionEvent) =>
  `${e.kind === "clawback" ? MONEY_WORDS.clawedBack : "Returned"} ${on(e.cents, e.on_date)}${e.reason ? `: ${e.reason}` : ""}`;
const feeStatus = (status: string) => FEE_STATUS_WORDS[status as keyof typeof FEE_STATUS_WORDS] ?? "Status not known";

function Facts({ label, items }: { label: string; items: [string, ReactNode][] }) {
  return (
    <dl aria-label={label} className="grid grid-cols-[minmax(0,12rem)_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
      {items.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="text-muted-foreground break-words">{term}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// The deal's money (Funding Task 27, spec §9.1, §9.2), for holders of the money power only: the page loads none of it for anyone else.
// The fee line, or why there is none; the lender's commission with its payout, variance, clawback window, the clawed-back and returned
// totals and every clawback and return as its own line (FR53). Every amount in dollars, every day in words, every unset value "not
// stated", every state in words. Each form calls one money definer; the result line below stays when a form closes, and is cleared when
// any form inside is sent, so the same result is announced again (fix round 1, M5). No commission: only the fee line (the lender hub is off
// for the client's plan, plans spec §9.4; the fee stays on the funding pack).
export function MoneySection({ fee, commission, events, today }: { fee: FeeLine | null; commission: CommissionLine | null; events: CommissionEvent[]; today: string }) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const statusRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (message) statusRef.current?.focus();
  }, [message]);
  const done = (text: string) => {
    setMessage(text);
    router.refresh();
  };
  const reason = commission !== null && commission.fee_reason !== null && Object.hasOwn(NO_FEE_TEXT, commission.fee_reason) ? NO_FEE_TEXT[commission.fee_reason as NoFeeReason] : null;

  return (
    <div className="flex flex-col gap-4" onSubmitCapture={() => setMessage("")}>
      <div className="flex flex-col gap-2">
        <h3 className="font-medium">{MONEY_WORDS.fee}</h3>
        {fee ? (
          <>
            <Facts
              label={MONEY_WORDS.fee}
              items={[
                [MONEY_WORDS.terms, feeTermsWords(fee)],
                ...(fee.rate_bp === null ? [] : [[fee.basis === "funded_amount" ? MONEY_WORDS.baseFunded : MONEY_WORDS.base, usd(fee.base_cents)] as [string, ReactNode]]),
                [MONEY_WORDS.amountFee, money(fee.amount_cents)],
                [MONEY_WORDS.status, feeStatus(fee.status)],
                [MONEY_WORDS.invoiceRef, fee.invoice_ref ?? NOT_STATED],
                [MONEY_WORDS.invoicedOn, day(fee.invoiced_on)],
                [MONEY_WORDS.paid, on(fee.paid_cents, fee.paid_on)],
              ]}
            />
            <p className="meta">
              {MONEY_WORDS.invoiceTool} <InvoicesLink />
            </p>
            {/* EN191 (review I1): a line not billed yet, or one whose own invoice was voided; never one billed in another tool */}
            {((fee.status === "to_invoice" && !fee.invoice_ref) || (fee.status === "invoiced" && fee.invoices?.status === "void")) && (
              <InvoiceFeeButton feeId={fee.id} onDone={() => done(MONEY_WORDS.feeInvoiced)} />
            )}
            {fee.status !== "void" && (
              <Collapsible flat title={MONEY_WORDS.editFee}>
                <FeeForm fee={fee} onDone={() => done(MONEY_WORDS.feeSaved)} />
              </Collapsible>
            )}
          </>
        ) : (
          <p>{reason ?? NOT_STATED}</p>
        )}
      </div>

      {commission && (
        <div className="flex flex-col gap-2 border-t pt-3">
          <h3 className="font-medium">{MONEY_WORDS.commission}</h3>
          <Facts
            label={MONEY_WORDS.commission}
            items={[
              [MONEY_WORDS.lender, commission.lender],
              [MONEY_WORDS.expected, money(commission.expected_cents)],
              [MONEY_WORDS.due, day(commission.due_on)],
              [MONEY_WORDS.payout, payoutWords(commission, today)],
              [MONEY_WORDS.received, on(commission.received_cents, commission.received_on)],
              [MONEY_WORDS.variance, varianceWords(commission.expected_cents, commission.received_cents)],
              [MONEY_WORDS.clawbackEnds, day(commission.clawback_ends_on)],
              [MONEY_WORDS.clawedBack, money(commission.clawed_back_cents)],
              [MONEY_WORDS.returned, money(commission.returned_cents)],
            ]}
          />
          <h4 className="text-sm font-medium">{MONEY_WORDS.events}</h4>
          {events.length === 0 ? (
            <p className="text-sm">{MONEY_WORDS.noEvents}</p>
          ) : (
            <ul aria-label={MONEY_WORDS.events} className="flex list-disc flex-col gap-1 pl-5 text-sm">
              {events.map((e) => (
                <li key={e.id} className="break-words">
                  {eventWords(e)}
                </li>
              ))}
            </ul>
          )}
          <Collapsible flat title={MONEY_WORDS.recordPayout}>
            <PayoutForm id={commission.id} today={today} onDone={(received) => done(shortWords(commission.expected_cents, received) ?? MONEY_WORDS.payoutSaved)} />
          </Collapsible>
          {/* offered while something received is not clawed back yet, and a return while less came back than was clawed back; the
              database holds both caps */}
          {commission.received_cents !== null && (commission.clawed_back_cents ?? 0) < commission.received_cents && (
            <Collapsible flat title={MONEY_WORDS.recordClawback}>
              <ConfirmedForm
                today={today}
                withReason
                button={MONEY_WORDS.clawbackButton}
                question={MONEY_WORDS.clawbackConfirm}
                send={(f) => recordClawback({ commission_id: commission.id, amount: f.amount, on: f.on, reason: f.reason })}
                onDone={() => done(MONEY_WORDS.clawbackSaved)}
              />
            </Collapsible>
          )}
          {(commission.returned_cents ?? 0) < (commission.clawed_back_cents ?? 0) && (
            <Collapsible flat title={MONEY_WORDS.recordReturned}>
              <ConfirmedForm
                today={today}
                button={MONEY_WORDS.returnedButton}
                question={MONEY_WORDS.returnedConfirm}
                send={(f) => recordReturned({ commission_id: commission.id, amount: f.amount, on: f.on })}
                onDone={() => done(MONEY_WORDS.returnedSaved)}
              />
            </Collapsible>
          )}
        </div>
      )}

      <p ref={statusRef} role="status" tabIndex={-1} className="min-h-5 text-sm">
        {message}
      </p>
      {message === MONEY_WORDS.feeInvoiced && (
        <p className="text-sm">
          <InvoicesLink />
        </p>
      )}
    </div>
  );
}

// EN664: Invoices on the deal page; on the funding route they sit under More, folded, and "#invoices" opens it (phase.tsx MORE_PARTS)
function InvoicesLink() {
  return (
    <a href="#invoices" className="inline-flex min-h-6 items-center rounded-sm text-foreground underline underline-offset-4 hover:no-underline">
      Go to Invoices
    </a>
  );
}

// "Invoice this fee" (Task 34a): the fee line becomes a draft invoice on the client's default provider (invoiceFee); a refusal is said
// next to the button.
function InvoiceFeeButton({ feeId, onDone }: { feeId: number; onDone: () => void }) {
  const p = useId();
  const { busy, error, submit } = useSubmit();
  async function onClick() {
    if (await submit(() => invoiceFee({ fee_id: feeId }))) onDone();
  }
  return (
    <div className="flex flex-col gap-2">
      <Button type="button" variant="outline" className="w-fit" disabled={busy} onClick={onClick}>
        {MONEY_WORDS.invoiceFee}
      </Button>
      <FocusedError id={`${p}error`} message={error} />
    </div>
  );
}

// The fee line's status, invoice and payment; its fee is the one the client agreed to (FX-0) and does not change here. The database refuses
// a step back in status.
function FeeForm({ fee, onDone }: { fee: FeeLine; onDone: () => void }) {
  const p = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const close = useCloseCollapsible();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(`${p}${name}`) ?? "");
    const saved = await submit(() =>
      updateFee({ fee_id: fee.id, status: field("status"), invoice_ref: field("ref"), invoiced_on: field("invoiced"), paid_on: field("paid_on"), paid: field("paid") }),
    );
    if (!saved) return;
    close();
    onDone();
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label={MONEY_WORDS.status} id={`${p}status`} defaultValue={fee.status} error={fieldErrors.status ?? null}>
          {FEE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {FEE_STATUS_WORDS[s]}
            </option>
          ))}
        </SelectField>
        <TextField label={MONEY_WORDS.invoiceRef} id={`${p}ref`} maxLength={100} defaultValue={fee.invoice_ref ?? ""} error={fieldErrors.invoice_ref ?? null} />
        <TextField label={MONEY_WORDS.invoicedOn} id={`${p}invoiced`} type="date" defaultValue={fee.invoiced_on ?? ""} error={fieldErrors.invoiced_on ?? null} />
        <TextField label={MONEY_WORDS.paidOn} id={`${p}paid_on`} type="date" defaultValue={fee.paid_on ?? ""} error={fieldErrors.paid_on ?? null} />
        <TextField
          label={MONEY_WORDS.paidAmount}
          id={`${p}paid`}
          inputMode="decimal"
          defaultValue={dollarsText(fee.paid_cents)}
          error={fieldErrors.paid ?? null}
        />
      </div>
      <FocusedError id={`${p}error`} message={Object.keys(fieldErrors).length > 0 ? null : error} />
      <div>
        <Button type="submit" disabled={busy}>
          {MONEY_WORDS.saveFee}
        </Button>
      </div>
    </form>
  );
}

// The lender's payout, the total received so far; it closes the late-payout task once that reaches the expected amount (F2-3).
function PayoutForm({ id, today, onDone }: { id: number; today: string; onDone: (receivedCents: number) => void }) {
  const p = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const close = useCloseCollapsible();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const saved = await submit(() =>
      recordCommission({ commission_id: id, received: String(data.get(`${p}amount`) ?? ""), received_on: String(data.get(`${p}on`) ?? "") }),
    );
    if (!saved) return;
    close();
    onDone(saved.received_cents);
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label={MONEY_WORDS.amountReceived}
          id={`${p}amount`}
          inputMode="decimal"
          autoComplete="off"
          hint={MONEY_WORDS.amountReceivedHint}
          error={fieldErrors.received ?? null}
        />
        <TextField label={MONEY_WORDS.receivedOn} id={`${p}on`} type="date" defaultValue={today} error={fieldErrors.received_on ?? null} />
      </div>
      <FocusedError id={`${p}error`} message={Object.keys(fieldErrors).length > 0 ? null : error} />
      <div>
        <Button type="submit" disabled={busy}>
          {MONEY_WORDS.savePayout}
        </Button>
      </div>
    </form>
  );
}

type Entry = { amount: string; on: string; reason: string };

// A clawback or a return: the amount, the day (and for a clawback the reason), then a confirm step before it is recorded.
function ConfirmedForm({ today, withReason = false, button, question, send, onDone }: {
  today: string;
  withReason?: boolean;
  button: string;
  question: string;
  send: (entry: Entry) => Promise<ActionResult<{ id: number }>>;
  onDone: () => void;
}) {
  const p = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const close = useCloseCollapsible();
  const [confirming, setConfirming] = useState(false);
  const askRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirming) {
      setConfirming(true);
      return;
    }
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(`${p}${name}`) ?? "");
    const saved = await submit(() => send({ amount: field("amount"), on: field("on"), reason: field("reason") }));
    setConfirming(false);
    if (!saved) return;
    close();
    onDone();
  }
  function cancel() {
    setConfirming(false);
    askRef.current?.focus();
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label={MONEY_WORDS.amount} id={`${p}amount`} inputMode="decimal" autoComplete="off" error={fieldErrors.amount ?? null} />
        <TextField label={MONEY_WORDS.on} id={`${p}on`} type="date" defaultValue={today} error={fieldErrors.on ?? null} />
        {withReason && <TextField label={MONEY_WORDS.reason} id={`${p}reason`} maxLength={500} error={fieldErrors.reason ?? null} />}
      </div>
      <FocusedError id={`${p}error`} message={Object.keys(fieldErrors).length > 0 ? null : error} />
      <div>
        {/* a submit button while not confirming: a click or Enter in a field asks first (onSubmit), then the confirm button sends */}
        <Button ref={askRef} type={confirming ? "button" : "submit"} variant={confirming ? "outline" : "default"} disabled={busy} aria-expanded={confirming}>
          {button}
        </Button>
      </div>
      {confirming && (
        <div className="flex flex-col gap-2 rounded-md border p-3">
          <p id={`${p}confirm`} className="text-sm">
            {question}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button ref={confirmRef} type="submit" disabled={busy} aria-describedby={`${p}confirm`}>
              {MONEY_WORDS.confirm}
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
              {MONEY_WORDS.cancel}
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}
