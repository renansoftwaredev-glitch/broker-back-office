"use client";

import { CircleCheck, CircleX, Wallet } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { useCloseCollapsible } from "@/components/collapsible";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { clearCommissionRule, decideCommissionLine, recordPayout, saveCommissionRule } from "@/lib/actions/commissions";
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

/** Approve or cancel one line. `label`: what the line is, for the buttons' accessible names. */
export function LineButtons({ clientId, lineId, label }: { clientId: number; lineId: number; label: string }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  async function decide(approve: boolean) {
    if (!(await submit(() => decideCommissionLine({ client_id: clientId, id: lineId, approve })))) return;
    router.refresh();
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => decide(true)} aria-label={`Approve ${label}`}>
          <CircleCheck aria-hidden="true" />
          Approve
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => decide(false)} aria-label={`Cancel ${label}`}>
          <CircleX aria-hidden="true" />
          Cancel line
        </Button>
      </div>
      <FormError id={`line-${lineId}-error`} message={error} />
    </div>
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
