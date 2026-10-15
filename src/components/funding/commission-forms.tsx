"use client";

import { CircleCheck, CircleX, Wallet } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { useCloseCollapsible } from "@/components/collapsible";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import {
  adjustCommission,
  approveCommissionLine,
  cancelCommissionLine,
  catchUpCommissionLine,
  clearCommissionRule,
  recordPayout,
  saveCommissionRule,
  voidPayout,
} from "@/lib/actions/commissions";
import type { ActionResult } from "@/lib/actions/result";
import { dollarsText, formatMoney } from "@/lib/money";
import { PAYOUT_METHODS } from "@/lib/partners/commissions";

// Partner commissions, the staff forms (Task 94d; mockups mock-staff-commissions, mock-staff-partner-commission). Money holders only (the
// page shows them to no one else, and every definer checks again). Each says what happened in a status line; the page refreshes from the
// server after a change.

const text = (form: HTMLFormElement, name: string) => String(new FormData(form).get(name) ?? "");

function Status({ message }: { message: string }) {
  return (
    <p role="status" className="min-h-5 text-sm">
      {message}
    </p>
  );
}

/**
 * A permanent step behind a reason (fix round 1, I3): the button opens a short form that says what changes and asks why (staff only, never
 * shown to the partner); "Keep it" closes it and puts focus back on the button. No modal: it opens in place.
 */
export function ReasonConfirm({
  id,
  trigger,
  triggerName,
  question,
  confirm,
  run,
  variant = "ghost",
  icon,
}: {
  id: string;
  trigger: string;
  triggerName: string; // the button's accessible name (starts with `trigger`, WCAG 2.5.3)
  question: string;
  confirm: string;
  run: (reason: string) => Promise<ActionResult<{ id: number }>>;
  variant?: "ghost" | "outline";
  icon?: ReactNode;
}) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!(await submit(() => run(text(event.currentTarget, `${id}-reason`))))) return;
    setOpen(false);
    router.refresh();
  }
  if (!open)
    return (
      <Button ref={button} type="button" variant={variant} size="sm" onClick={() => setOpen(true)} aria-label={triggerName}>
        {icon}
        {trigger}
      </Button>
    );
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} className="flex w-full max-w-md flex-col gap-3 rounded-lg border bg-card p-3 text-left">
      <p className="text-sm font-medium">{question}</p>
      <TextField label="Why (only your team sees this)" id={`${id}-reason`} required maxLength={500} autoFocus error={fieldErrors.reason} />
      <FormError id={`${id}-error`} message={error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          {confirm}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            setOpen(false);
            requestAnimationFrame(() => button.current?.focus());
          }}
        >
          Keep it
        </Button>
      </div>
    </form>
  );
}

/** Approve or cancel one line. `label`: what the line is, for the buttons' accessible names; `amount`: its amount in words. */
export function LineButtons({ clientId, lineId, label, amount }: { clientId: number; lineId: number; label: string; amount: string }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  async function approve() {
    if (!(await submit(() => approveCommissionLine({ client_id: clientId, id: lineId })))) return;
    router.refresh();
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={approve} aria-label={`Approve ${label}`}>
          <CircleCheck aria-hidden="true" />
          Approve
        </Button>
        <ReasonConfirm
          id={`cancel-${lineId}`}
          trigger="Cancel line"
          triggerName={`Cancel line: ${label}`}
          question={`Cancel ${label} of ${amount}? The partner sees it as Cancelled, and it cannot be approved again.`}
          confirm="Cancel the line"
          icon={<CircleX aria-hidden="true" />}
          run={(reason) => cancelCommissionLine({ client_id: clientId, id: lineId, reason })}
        />
      </div>
      <FormError id={`line-${lineId}-error`} message={error} />
    </div>
  );
}

/** A plus or minus adjustment to what the partner earns, with the reason (fix round 1, I2). */
export function AdjustForm({ clientId, partnerId }: { clientId: number; partnerId: number }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const id = `adjust-${partnerId}`;
  const radio = "flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg border bg-card px-4 text-sm has-[:checked]:border-primary has-[:checked]:ring-1 has-[:checked]:ring-primary";
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setStatus("");
    const direction = text(form, `${id}-direction`) === "take" ? "take" : "add";
    if (!(await submit(() => adjustCommission({ client_id: clientId, partner_id: partnerId, direction, amount: text(form, `${id}-amount`), reason: text(form, `${id}-reason`) })))) return;
    form.reset();
    setStatus("Adjustment added. Approve it on Commissions.");
    router.refresh();
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">The adjustment</legend>
        <div className="flex flex-wrap gap-2">
          <label className={radio}>
            <input type="radio" name={`${id}-direction`} value="add" defaultChecked className="size-4 accent-primary" />
            Add to what they earn
          </label>
          <label className={radio}>
            <input type="radio" name={`${id}-direction`} value="take" className="size-4 accent-primary" />
            Take off what they earn
          </label>
        </div>
      </fieldset>
      <div className="w-40">
        <TextField label="Amount in dollars" id={`${id}-amount`} inputMode="decimal" required maxLength={20} error={fieldErrors.amount} />
      </div>
      <TextField
        label="Why (only your team sees this)"
        id={`${id}-reason`}
        required
        maxLength={500}
        hint="For example, the fee was corrected after it was paid. The partner sees only Adjustment and the amount."
        error={fieldErrors.reason}
      />
      <FormError id={`${id}-error`} message={error} />
      <div>
        <Button type="submit" disabled={busy}>
          Add the adjustment
        </Button>
      </div>
      <Status message={status} />
    </form>
  );
}

/** The earned line of a referral whose fee is already paid, at today's rate (fix round 1, I2). */
export function CatchUpButton({ clientId, referralId, label }: { clientId: number; referralId: number; label: string }) {
  return (
    <ReasonConfirm
      id={`catch-up-${referralId}`}
      trigger="Add the line"
      triggerName={`Add the line: ${label}`}
      question={`Add ${label} at today's rate? It waits in To approve.`}
      confirm="Add the line"
      variant="outline"
      run={(reason) => catchUpCommissionLine({ client_id: clientId, referral_id: referralId, reason })}
    />
  );
}

/** Void a recorded payout (fix round 1, I1). */
export function VoidPayoutButton({ clientId, payoutId, label }: { clientId: number; payoutId: number; label: string }) {
  return (
    <ReasonConfirm
      id={`void-payout-${payoutId}`}
      trigger="Void payout"
      triggerName={`Void payout: ${label}`}
      question={`Void the ${label}? Its lines go back to Ready to pay, and the partner no longer sees it.`}
      confirm="Void the payout"
      run={(reason) => voidPayout({ client_id: clientId, id: payoutId, reason })}
    />
  );
}

/** Record a payout of the partner's approved lines shown above it, at their total. */
export function PayoutForm({ clientId, partnerId, partner, lineIds, totalCents, today }: { clientId: number; partnerId: number; partner: string; lineIds: number[]; totalCents: number; today: string }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const id = `payout-${partnerId}`;
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const saved = await submit(
      () => recordPayout({ client_id: clientId, partner_id: partnerId, line_ids: lineIds, total_cents: totalCents, paid_on: text(form, `${id}-on`), method: text(form, `${id}-how`), reference: text(form, `${id}-ref`) }),
      true,
    );
    // this form goes away with its paid lines: the page says what was recorded (?paid=<payout>)
    if (saved) router.replace(`/clients/${clientId}/funding/partners/commissions?paid=${saved.id}`, { scroll: false });
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} aria-label={`Record a payout to ${partner}`} className="grid gap-3 border-t p-4 sm:grid-cols-[repeat(3,minmax(0,12rem))_auto] sm:items-end">
      <TextField label="Paid on" id={`${id}-on`} type="date" defaultValue={today} max={today} required error={fieldErrors.paid_on} />
      <SelectField label="How" id={`${id}-how`} defaultValue="check" error={fieldErrors.method}>
        {PAYOUT_METHODS.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </SelectField>
      <TextField label="Reference (optional)" id={`${id}-ref`} maxLength={100} placeholder="Check 1042" error={fieldErrors.reference} />
      <Button type="submit" disabled={busy} className="min-h-9">
        <Wallet aria-hidden="true" />
        {`Record payout of ${formatMoney(totalCents)}`}
      </Button>
      <div className="sm:col-span-4">
        <FormError id={`${id}-error`} message={error} />
      </div>
    </form>
  );
}

/** The program rate (partnerId null) or a partner's own: a percent of the fee or a flat amount. */
export function RuleForm({ clientId, partnerId, rule }: { clientId: number; partnerId: number | null; rule: { kind: string; rate_bp: number | null; flat_cents: number | null } | null }) {
  const router = useRouter();
  const close = useCloseCollapsible();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const [kind, setKind] = useState(rule?.kind ?? "percent");
  const id = partnerId ? `rule-${partnerId}` : "rule-program";
  const radio = "flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg border bg-card px-4 text-sm has-[:checked]:border-primary has-[:checked]:ring-1 has-[:checked]:ring-primary";
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setStatus("");
    if (!(await submit(() => saveCommissionRule({ client_id: clientId, partner_id: partnerId, kind: kind as "percent" | "flat", value: text(form, `${id}-value`) })))) return;
    setStatus("Rate saved.");
    close();
    router.refresh();
  }
  const current = rule?.kind === kind ? (kind === "percent" ? String((rule.rate_bp ?? 0) / 100) : dollarsText(rule.flat_cents)) : "";
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Commission is</legend>
        <div className="flex flex-wrap gap-2">
          <label className={radio}>
            <input type="radio" name={`${id}-kind`} value="percent" checked={kind === "percent"} onChange={() => setKind("percent")} className="size-4 accent-primary" />A percent of the fee
          </label>
          <label className={radio}>
            <input type="radio" name={`${id}-kind`} value="flat" checked={kind === "flat"} onChange={() => setKind("flat")} className="size-4 accent-primary" />A flat amount
          </label>
        </div>
      </fieldset>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-40">
          <TextField
            key={kind}
            label={kind === "percent" ? "Percent" : "Amount in dollars"}
            id={`${id}-value`}
            inputMode="decimal"
            defaultValue={current}
            required
            maxLength={20}
            error={fieldErrors.value}
          />
        </div>
        <Button type="submit" disabled={busy}>
          Save rate
        </Button>
      </div>
      <FormError id={`${id}-error`} message={error} />
      <Status message={status} />
    </form>
  );
}

/** A partner goes back to the program rate. */
export function ClearRuleButton({ clientId, partnerId }: { clientId: number; partnerId: number }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  async function clear() {
    if (!(await submit(() => clearCommissionRule({ client_id: clientId, partner_id: partnerId })))) return;
    router.refresh();
  }
  return (
    <div className="flex flex-col gap-1">
      <div>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={clear}>
          Use the program rate
        </Button>
      </div>
      <FormError id={`rule-clear-${partnerId}-error`} message={error} />
    </div>
  );
}
