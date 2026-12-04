"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { FocusedError } from "@/components/focused-error";
import { TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { useSubmit } from "@/components/use-submit";
import { addLateFee, correctFeePayment, markFeePaid, recordClawback, recordCommission, recordFeeBill, recordReturned, voidFee } from "@/lib/actions/money";
import type { ActionResult } from "@/lib/actions/result";
import { dayWords } from "@/lib/funding/lenders";
import {
  FEE_WORDS, type FeeFigures, feeMeaning, feeView, MONEY_WORDS, NO_FEE_TEXT, type NoFeeReason, owedCents, payoutWords, shortWords, varianceWords,
} from "@/lib/funding/money";
import { dollarsText } from "@/lib/money";
import { usd } from "@/lib/proposals/figure";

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
// Our fee (F2-A, spec §5.4), or why there is none; the lender's commission with its payout, variance, clawback window, the clawed-back and
// returned totals and every clawback and return as its own line (FR53). Every amount in dollars, every day in words, every unset value
// "not stated", every state in words. Each form calls one money definer; the result line below stays when a form closes, and is cleared
// when any form inside is sent, so the same result is announced again (fix round 1, M5). No commission: only the fee (the lender hub is off
// for the client's plan, plans spec §9.4; the fee stays on the funding pack). `admin`: the viewer is an owner or admin (Correct the payment,
// Void this fee); `business`: the name the late-fee question says.
export function MoneySection({ fee, commission, events, today, business, admin }: {
  fee: FeeFigures | null;
  commission: CommissionLine | null;
  events: CommissionEvent[];
  today: string;
  business: string;
  admin: boolean;
}) {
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
        <h3 className="font-medium">{FEE_WORDS.heading}</h3>
        {fee ? <OurFee fee={fee} today={today} business={business} admin={admin} done={done} /> : <p>{reason ?? NOT_STATED}</p>}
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
    </div>
  );
}

// Our fee (F2-A, spec §5.4): the amount and its chip, its one-line meaning, the state's lines and the one path for a funding fee: Record the
// bill you sent, Add the late fee, Mark paid; owners and admins also Correct the payment (a paid or part-paid line) and Void this fee.
// Invoice this fee and the generic fee form are gone from here: a funding fee is billed in FastAppPros and only recorded here (D3).
function OurFee({ fee, today, business, admin, done }: { fee: FeeFigures; today: string; business: string; admin: boolean; done: (text: string) => void }) {
  const view = feeView(fee);
  const paidSome = fee.status === "paid" || (fee.status === "invoiced" && (fee.paid_cents ?? 0) > 0);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-xl font-medium tabular-nums">{usd(fee.amount_cents)}</span>
        <Chip tone={view.chip.tone}>{view.chip.text}</Chip>
      </div>
      <p className="meta max-w-prose">{feeMeaning(fee)}</p>
      {view.lines.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {view.lines.map((line) => (
            <li key={line} className="break-words tabular-nums">
              {line}
            </li>
          ))}
        </ul>
      )}
      {fee.invoice_ref && <p className="meta break-words">Reference in your invoicing tool: {fee.invoice_ref}</p>}
      {fee.status === "invoiced" && <p className="meta">{FEE_WORDS.owedMeaning}</p>}
      {view.actions.includes("record_bill") && (
        <Collapsible flat title={FEE_WORDS.recordBill}>
          <BillForm feeId={fee.id} today={today} onDone={() => done(FEE_WORDS.billSaved)} />
        </Collapsible>
      )}
      {view.actions.includes("add_late") && (
        <Collapsible flat title={FEE_WORDS.addLate(view.addLateCents)}>
          <AddLate feeId={fee.id} question={FEE_WORDS.addLateQuestion(view.addLateCents, business)} onDone={() => done(FEE_WORDS.lateAdded)} />
        </Collapsible>
      )}
      {view.actions.includes("mark_paid") && (
        <Collapsible flat title={FEE_WORDS.markPaid}>
          <PaidForm fee={fee} today={today} onDone={(owed) => done(FEE_WORDS.paidSaved(owed))} />
        </Collapsible>
      )}
      {paidSome &&
        (admin ? (
          <Collapsible flat title={FEE_WORDS.correct}>
            <CorrectForm fee={fee} onDone={() => done(FEE_WORDS.corrected)} />
          </Collapsible>
        ) : (
          <p className="meta">{FEE_WORDS.askAdmin}</p>
        ))}
      {admin && fee.status !== "void" && fee.status !== "paid" && (
        <Collapsible flat title={FEE_WORDS.voidFee}>
          <VoidForm feeId={fee.id} onDone={() => done(FEE_WORDS.voided)} />
        </Collapsible>
      )}
    </>
  );
}

const field = (form: HTMLFormElement, name: string) => String(new FormData(form).get(name) ?? "");
const errorOf = (error: string | null, fieldErrors: Record<string, string>) => (Object.keys(fieldErrors).length > 0 ? null : error);

// Record the bill you sent: the day billed (today by default) and the FastAppPros reference.
function BillForm({ feeId, today, onDone }: { feeId: number; today: string; onDone: () => void }) {
  const p = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const close = useCloseCollapsible();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(await submit(() => recordFeeBill({ fee_id: feeId, invoiced_on: field(form, `${p}on`), invoice_ref: field(form, `${p}ref`) })))) return;
    close();
    onDone();
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{FEE_WORDS.billHint}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label={FEE_WORDS.billedOn} id={`${p}on`} type="date" defaultValue={today} error={fieldErrors.invoiced_on ?? null} />
        <TextField label={FEE_WORDS.reference} id={`${p}ref`} maxLength={100} autoComplete="off" error={fieldErrors.invoice_ref ?? null} />
      </div>
      <FocusedError id={`${p}error`} message={errorOf(error, fieldErrors)} />
      <div>
        <Button type="submit" disabled={busy}>
          {FEE_WORDS.save}
        </Button>
      </div>
    </form>
  );
}

// Add the late fee, asked first in its own words: the late fee so far as of the client's today.
function AddLate({ feeId, question, onDone }: { feeId: number; question: string; onDone: () => void }) {
  const p = useId();
  const { busy, error, submit } = useSubmit();
  const close = useCloseCollapsible();
  async function add() {
    if (!(await submit(() => addLateFee({ fee_id: feeId, on: "" })))) return;
    close();
    onDone();
  }
  return (
    <div className="flex flex-col gap-2">
      <p id={`${p}question`} className="text-sm">
        {question}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={busy} aria-describedby={`${p}question`} onClick={add}>
          {FEE_WORDS.addLateConfirm}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={close}>
          {FEE_WORDS.cancel}
        </Button>
      </div>
      <FocusedError id={`${p}error`} message={error} />
    </div>
  );
}

// Mark paid: "Amount paid now" (what is owed, to start) and the day the client paid. While a late fee as of that day is not added, the
// database saves nothing and the form warns: Add the late fee first (as of the typed day) or Save without it. Fix round 1 (EN894, I2): Add
// the late fee first keeps what is in the amount, says what is owed now and returns to the amount, so §5.6's default path saves the $6,000
// typed and leaves the $25 owed; the amount follows the line only while it still holds what was prefilled. A new Paid on clears the warning.
// F2-J (ruling EN941, 6): Paid on starts at the client's today.
function PaidForm({ fee, today, onDone }: { fee: FeeFigures; today: string; onDone: (owedCents: number) => void }) {
  const p = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const close = useCloseCollapsible();
  const router = useRouter();
  const owed = owedCents(fee);
  const [amount, setAmount] = useState(dollarsText(owed));
  // what the amount was last prefilled with, for what owed: when the line changes, an amount still holding it follows; a typed one stays
  const [prefill, setPrefill] = useState({ owed, text: dollarsText(owed) });
  if (prefill.owed !== owed) {
    const follow = amount === prefill.text;
    setPrefill({ owed, text: follow ? dollarsText(owed) : prefill.text });
    if (follow) setAmount(dollarsText(owed));
  }
  const [warning, setWarning] = useState<{ cents: number; on: string } | null>(null);
  const [note, setNote] = useState("");
  const warningRef = useRef<HTMLParagraphElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (warning) warningRef.current?.focus();
  }, [warning]);

  async function save(withoutLate: boolean) {
    const form = formRef.current!;
    const on = field(form, `${p}on`);
    setNote("");
    const saved = await submit(() => markFeePaid({ fee_id: fee.id, amount, paid_on: on, without_late: withoutLate }));
    if (!saved) return;
    if (!saved.saved) {
      setWarning({ cents: saved.late_cents, on });
      return;
    }
    setWarning(null);
    // the next payment starts from what is owed now
    setAmount(dollarsText(saved.owed_cents));
    setPrefill({ owed: saved.owed_cents, text: dollarsText(saved.owed_cents) });
    close();
    onDone(saved.owed_cents);
  }
  async function addFirst() {
    if (!warning) return;
    const added = await submit(() => addLateFee({ fee_id: fee.id, on: warning.on }));
    if (!added) return;
    const now = owedCents({ ...fee, late_fee_cents: added.late_fee_cents });
    setWarning(null);
    // the amount in the field stays: the line's new owed is no prefill to follow
    setPrefill({ owed: now, text: dollarsText(now) });
    setNote(FEE_WORDS.lateAddedOwed(now));
    amountRef.current?.focus();
    router.refresh(); // the section's late fee lines say it is added
  }
  return (
    <form
      ref={formRef}
      method="post"
      onSubmit={(event) => {
        event.preventDefault();
        void save(false);
      }}
      noValidate
      className="flex flex-col gap-3"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          ref={amountRef}
          label={FEE_WORDS.amountNow}
          id={`${p}amount`}
          inputMode="decimal"
          autoComplete="off"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          error={fieldErrors.amount ?? null}
        />
        <TextField
          label={FEE_WORDS.paidOn}
          id={`${p}on`}
          type="date"
          required
          defaultValue={today}
          hint={FEE_WORDS.paidHint}
          onChange={() => setWarning(null)}
          error={fieldErrors.paid_on ?? null}
        />
      </div>
      <p aria-live="polite" className="text-sm">
        {note}
      </p>
      <FocusedError id={`${p}error`} message={errorOf(error, fieldErrors)} />
      {warning ? (
        <div role="alert" className="flex flex-col gap-2 rounded-md border border-warning/30 bg-warning-soft p-3">
          <p ref={warningRef} tabIndex={-1} className="text-sm text-foreground">
            {FEE_WORDS.lateWarning(warning.cents)}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy} onClick={addFirst}>
              {FEE_WORDS.addFirst}
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => void save(true)}>
              {FEE_WORDS.saveWithout}
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <Button type="submit" disabled={busy}>
            {FEE_WORDS.savePayment}
          </Button>
        </div>
      )}
    </form>
  );
}

// Correct the payment (owners and admins): the total paid so far, its day and why.
function CorrectForm({ fee, onDone }: { fee: FeeFigures; onDone: () => void }) {
  const p = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const close = useCloseCollapsible();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const saved = await submit(() =>
      correctFeePayment({ fee_id: fee.id, total: field(form, `${p}total`), paid_on: field(form, `${p}on`), reason: field(form, `${p}why`) }),
    );
    if (!saved) return;
    close();
    onDone();
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label={FEE_WORDS.totalPaid} id={`${p}total`} inputMode="decimal" autoComplete="off" defaultValue={dollarsText(fee.paid_cents)} error={fieldErrors.total ?? null} />
        <TextField label={FEE_WORDS.paidOn} id={`${p}on`} type="date" defaultValue={fee.paid_on ?? ""} error={fieldErrors.paid_on ?? null} />
        <TextField label={FEE_WORDS.why} id={`${p}why`} maxLength={500} autoComplete="off" hint={FEE_WORDS.whyHint} error={fieldErrors.reason ?? null} />
      </div>
      <FocusedError id={`${p}error`} message={errorOf(error, fieldErrors)} />
      <div>
        <Button type="submit" disabled={busy}>
          {FEE_WORDS.saveCorrection}
        </Button>
      </div>
    </form>
  );
}

// Void this fee (owners and admins): why, then a confirm step, as a clawback asks first.
function VoidForm({ feeId, onDone }: { feeId: number; onDone: () => void }) {
  const p = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const close = useCloseCollapsible();
  const [confirming, setConfirming] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const askRef = useRef<HTMLButtonElement>(null);
  const cancelled = useRef(false);
  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
    else if (cancelled.current) askRef.current?.focus(); // Cancel: back to Void this fee
    cancelled.current = false;
  }, [confirming]);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirming) {
      setConfirming(true);
      return;
    }
    const reason = field(event.currentTarget, `${p}why`);
    const saved = await submit(() => voidFee({ fee_id: feeId, reason }));
    setConfirming(false);
    if (!saved) return;
    close();
    onDone();
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <TextField label={FEE_WORDS.why} id={`${p}why`} maxLength={500} autoComplete="off" hint={FEE_WORDS.whyHint} error={fieldErrors.reason ?? null} />
      <FocusedError id={`${p}error`} message={errorOf(error, fieldErrors)} />
      {confirming ? (
        <div className="flex flex-col gap-2 rounded-md border p-3">
          <p id={`${p}confirm`} className="text-sm">
            {FEE_WORDS.voidQuestion}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button ref={confirmRef} type="submit" variant="destructive" disabled={busy} aria-describedby={`${p}confirm`}>
              {FEE_WORDS.voidConfirm}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                cancelled.current = true;
                setConfirming(false);
              }}
            >
              {FEE_WORDS.cancel}
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <Button ref={askRef} type="submit" variant="outline" disabled={busy}>
            {FEE_WORDS.voidFee}
          </Button>
        </div>
      )}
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
