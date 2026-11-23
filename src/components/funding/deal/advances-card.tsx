"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { Panel } from "@/components/funding/deal/node";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { type AdvanceInput, markAdvanceOpen, markAdvancePaidOff, removeAdvance, saveAdvance } from "@/lib/actions/advances";
import { ADVANCE_SOURCES, ADVANCE_WORDS as W, advanceLine, type AdvanceRow, type AdvanceSuggestion, owedNow } from "@/lib/funding/advances";
import { EVERY_WORDS, PAYMENT_EVERY } from "@/lib/funding/offers";
import { dollarsText } from "@/lib/money";

// Task F2-D (funding F-2 spec §7.2, §7.4): the deal's current advances and loans in the Review phase. Each row in words with Edit and, while
// open, Mark paid off; Owed now under them; the statements' payees not on the list yet with Add to the list (a person adds each); Add an
// advance. Every action is one press, then Save for a form. `paidBy`: the lender of each of the deal's offers, by offer id, for "Paid off
// by Harbor Capital's funding". Fix round 1 (EN918): Still open on a row paid off by hand (I1); Remove, after a question, on the rows in
// `removable`, which a person added and no offer pays off (I2); Save gives focus back to the row's Edit (M7).
export function AdvancesCard({ opportunityId, first, today, rows, paidBy, suggestions, removable }: {
  opportunityId: number;
  first: string; // the client's first name: "Dana said"
  today: string; // the client's own day: the newest As of
  rows: AdvanceRow[];
  paidBy: Record<number, string>;
  suggestions: AdvanceSuggestion[];
  removable: number[]; // the rows Remove may take away (the database's delete policy decides the same)
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");

  async function run(press: () => ReturnType<typeof markAdvancePaidOff>, done: string) {
    setBusy(true);
    setError(null);
    setStatus("");
    try {
      const result = await press();
      if (!result.ok) return setError(result.error);
      setStatus(done);
      router.refresh();
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  const add = (s: AdvanceSuggestion) =>
    run(
      () => saveAdvance({ opportunity_id: opportunityId, lender_name: s.payee, balance: "", original: "", payback: "", payment: dollarsText(s.payment_cents), payment_every: s.every, terms_text: "", source: "statements", as_of: s.as_of }),
      `${s.payee} is on the list. Add its balance with Edit.`,
    );

  return (
    <Panel id="advances" title={W.title}>
      <p className="meta">{W.lead}</p>
      {rows.length === 0 ? (
        <p className="text-sm">{W.empty}</p>
      ) : (
        <>
          <ul aria-label={W.title} className="flex flex-col">
            {rows.map((r) => (
              <Row
                key={r.id}
                row={r}
                opportunityId={opportunityId}
                today={today}
                line={advanceLine(r, first, r.paid_off_offer_id === null ? null : (paidBy[r.paid_off_offer_id] ?? null))}
                busy={busy}
                onPaidOff={() => run(() => markAdvancePaidOff({ id: r.id }), `${r.lender_name} is marked paid off.`)}
                onOpen={() => run(() => markAdvanceOpen({ id: r.id }), `${r.lender_name} is open again.`)}
                onRemove={
                  removable.includes(r.id)
                    ? () => {
                        if (window.confirm(W.removeAsk(r.lender_name))) void run(() => removeAdvance({ id: r.id }), `${r.lender_name} is removed.`);
                      }
                    : null
                }
              />
            ))}
          </ul>
          <p className="text-sm font-medium tabular-nums">{owedNow(rows)}</p>
        </>
      )}
      {suggestions.length > 0 && (
        <section aria-labelledby="advances-found" className="flex flex-col gap-1 border-t pt-3">
          <h4 id="advances-found" className="text-sm font-medium">
            {W.suggestions}
          </h4>
          <ul className="flex flex-col">
            {suggestions.map((s) => (
              <li key={s.payee} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-1.5">
                <span className="min-w-0 text-sm break-words">{s.line}</span>
                <Button type="button" size="sm" variant="outline" disabled={busy} aria-label={`${W.addSuggestion}: ${s.payee}`} className="max-md:h-11" onClick={() => void add(s)}>
                  {W.addSuggestion}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <FormError id="advances-error" message={error} />
      <p role="status" className="text-sm empty:hidden">
        {status}
      </p>
      <Collapsible flat title={W.add}>
        <AdvanceForm opportunityId={opportunityId} row={null} today={today} />
      </Collapsible>
    </Panel>
  );
}

function Row({ row, opportunityId, today, line, busy, onPaidOff, onOpen, onRemove }: {
  row: AdvanceRow;
  opportunityId: number;
  today: string;
  line: string;
  busy: boolean;
  onPaidOff: () => void;
  onOpen: () => void;
  onRemove: (() => void) | null;
}) {
  const [editing, setEditing] = useState(false);
  const edit = useRef<HTMLButtonElement>(null);
  const form = `advance-${row.id}-form`;
  const button = (label: string, press: () => void) => (
    <Button type="button" size="sm" variant="outline" disabled={busy} aria-label={`${label}: ${row.lender_name}`} className="max-md:h-11" onClick={press}>
      {label}
    </Button>
  );
  return (
    <li className="flex flex-col gap-2 border-t py-2.5 first:border-t-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span className="min-w-0 text-sm break-words">{line}</span>
        <span className="flex flex-wrap gap-2">
          <Button ref={edit} type="button" size="sm" variant="outline" aria-label={`${W.edit}: ${row.lender_name}`} aria-expanded={editing} aria-controls={form} className="max-md:h-11" onClick={() => setEditing(!editing)}>
            {W.edit}
          </Button>
          {row.status === "open" && button(W.paidOff, onPaidOff)}
          {row.status === "paid_off" && row.paid_off_offer_id === null && button(W.stillOpen, onOpen)}
          {onRemove && button(W.remove, onRemove)}
        </span>
      </div>
      <div id={form} hidden={!editing}>
        {editing && (
          <AdvanceForm
            opportunityId={opportunityId}
            row={row}
            today={today}
            onSaved={() => {
              setEditing(false);
              edit.current?.focus();
            }}
          />
        )}
      </div>
    </li>
  );
}

// Add an advance, or Edit one: the lender and the balance now (a statements row may wait for its balance), the rest optional, where the
// figures came from (our own funding's row keeps its own) and the day they are as of.
function AdvanceForm({ opportunityId, row, today, onSaved }: { opportunityId: number; row: AdvanceRow | null; today: string; onSaved?: () => void }) {
  const router = useRouter();
  const close = useCloseCollapsible();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const p = `advance-${row?.id ?? "new"}-`;
  const field = (name: string) => ({ id: `${p}${name}`, error: fieldErrors[name] ?? null });
  const ours = row?.source === "funded_here";

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(`${p}${name}`) ?? "");
    const input: AdvanceInput = {
      opportunity_id: opportunityId,
      ...(row && { id: row.id }),
      lender_name: text("lender_name"),
      balance: text("balance"),
      original: text("original"),
      payback: text("payback"),
      payment: text("payment"),
      payment_every: text("payment_every") as AdvanceInput["payment_every"],
      terms_text: text("terms_text"),
      ...(!ours && { source: text("source") as AdvanceInput["source"] }),
      as_of: text("as_of"),
    };
    if (!(await submit(() => saveAdvance(input)))) return;
    if (!row) form.reset();
    (onSaved ?? close)();
    router.refresh();
  }

  const moneyField = (name: "balance" | "original" | "payback" | "payment", label: string, hint: string, cents: number | null | undefined) => (
    <TextField label={label} inputMode="decimal" autoComplete="off" {...field(name)} defaultValue={dollarsText(cents ?? null)} hint={hint} />
  );
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label={W.lender} {...field("lender_name")} defaultValue={row?.lender_name ?? ""} maxLength={120} autoComplete="off" />
        {!ours && (
          <SelectField label={W.source} {...field("source")} defaultValue={row?.source ?? "client"}>
            {ADVANCE_SOURCES.map((s) => (
              <option key={s} value={s}>
                {W.sources[s]}
              </option>
            ))}
          </SelectField>
        )}
        {moneyField("balance", W.balance, W.balanceHint, row?.balance_cents)}
        {moneyField("original", W.original, W.originalHint, row?.original_cents)}
        {moneyField("payback", W.payback, W.paybackHint, row?.payback_cents)}
        {moneyField("payment", W.payment, W.paymentHint, row?.payment_cents)}
        <SelectField label={W.every} {...field("payment_every")} defaultValue={row?.payment_every ?? ""}>
          <option value="">{W.everyNone}</option>
          {PAYMENT_EVERY.map((every) => (
            <option key={every} value={every}>
              {EVERY_WORDS[every]}
            </option>
          ))}
        </SelectField>
        <TextField label={W.asOf} type="date" {...field("as_of")} defaultValue={row?.as_of ?? today} max={today} hint={W.asOfHint} />
      </div>
      <TextField label={W.terms} {...field("terms_text")} defaultValue={row?.terms_text ?? ""} maxLength={200} />
      <FormError id={`${p}error`} message={Object.keys(fieldErrors).length > 0 ? null : error} />
      <div>
        <Button type="submit" disabled={busy} className="max-md:h-11">
          {W.save}
        </Button>
      </div>
    </form>
  );
}
