"use client";

import { type FormEvent, useId, useRef, useState } from "react";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { useSubmit } from "@/components/use-submit";
import { ConfirmDialog } from "@/components/workflow-list";
import { type BudgetLineInput, confirmBudget, newBudget, removeBudgetLine, requestBudgetProposal, saveBudgetLine, setBudgetLinks } from "@/lib/actions/grant-budget";
import {
  BASIS_KINDS, BUDGET_CATEGORIES, BUDGET_PERIODS_MAX, type BasisKind, type BudgetCategory, CATEGORY_LABELS, DIRECT_CATEGORIES, type FundingSource,
  LINE_DESCRIPTION_MAX, LINE_JUSTIFICATION_MAX,
} from "@/lib/grants/writer/budget/lines";
import { dollarsText, formatMoney, toCents } from "@/lib/money";

// The Budget page's controls (grant writer Phase 4 Task 15, spec §12, §18): start a budget, ask for a proposed structure (after the spend
// question of spec §7.3), add, edit, link and remove lines, and confirm. Every amount is integer cents and every quantity integer
// hundredths, read from the digits (toCents), never through a float; the database works out each amount and every total. A line replaced
// whole sends its updated_at exactly as the page read it (never through a Date, which drops microseconds and makes every save stale).
// Each control is checked again by its server action and its SQL writer.

const ASK = "This will use part of this month's AI allowance. Continue?"; // spec §7.3
const BASIS_WORDS: Readonly<Record<BasisKind, string>> = {
  client_to_provide: "For the client to provide",
  staff_entry: "Staff entry",
  fact: "A confirmed client fact",
  quote: "A rate or amount the funder states",
};
const SOURCE_WORDS: Readonly<Record<FundingSource, string>> = { request: "The grant (the request)", cost_share: "The applicant (cost share)" };
const NUMBER = "Use a number with up to two decimals, such as 2.5.";

export type SourceOption = { key: string; label: string };
export type SentenceOption = { sectionId: number; sectionTitle: string; sentences: { id: number; n: number; text: string }[] };
export type LineView = {
  id: number;
  period: number;
  category: BudgetCategory;
  description: string;
  quantityUnit: string | null;
  quantityHundredths: number | null;
  unitCostCents: number | null;
  amountCents: number | null;
  fundingSource: FundingSource;
  basisKind: BasisKind;
  basisRefKey: string | null;
  basisLabel: string | null; // the fact or rule its amount comes from, in words
  indirectBaseCategories: BudgetCategory[] | null;
  indirectRateBp: number | null;
  justification: string | null;
  updatedAt: string; // as the database gave it
  proposed: boolean;
  links: { sectionId: number; sentenceId: number }[];
  explained: boolean; // a link names a sentence its section's current text holds
};
type Ids = { clientId: number; budgetId: number };
type Options = { periods: number; facts: SourceOption[]; quotes: SourceOption[] };

// hundredths (or cents, or basis points) as the digits of a field: 250 is "2.5"; null is blank
const hundredthsText = (n: number | null) => (n === null ? "" : String(n / 100));
// a field's digits as hundredths: blank is none, anything else not a number with up to two decimals is refused
const hundredthsOf = (raw: FormDataEntryValue | null): number | null | undefined => {
  const text = String(raw ?? "").replace(/[$,\s]/g, "");
  return text === "" ? null : (toCents(text) ?? undefined);
};

/** Starts the budget (or a new one, on the new research) with its number of periods. */
export function StartBudget({ clientId, applicationId, again = false }: { clientId: number; applicationId: number; again?: boolean }) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submit(() => newBudget(clientId, applicationId, Number(new FormData(event.currentTarget).get("periods"))));
  }
  return (
    <form ref={formRef} onSubmit={(event) => void onSubmit(event)} className="flex max-w-md flex-col gap-3">
      <SelectField label="Budget periods" id="periods" defaultValue="1" error={fieldErrors.periods ?? null}
        hint="Usually years. Each line belongs to one period; a one-year grant has one.">
        {Array.from({ length: BUDGET_PERIODS_MAX }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
      </SelectField>
      <FormError id="start-budget-error" message={error} />
      <div>
        <Button type="submit" focusableWhenDisabled disabled={busy}>{busy ? "Starting…" : again ? "Start a new budget" : "Start the budget"}</Button>
      </div>
    </form>
  );
}

/** "Ask for a proposed structure": the model's lines for an empty budget, after the spend question. */
export function ProposalRequest({ clientId, budgetId }: Ids) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { busy, error, submit } = useSubmit();
  const [said, setSaid] = useState("");
  async function confirm() {
    if ((await submit(() => requestBudgetProposal(clientId, budgetId))) === null) return;
    dialog.current?.close();
    setSaid("Asked. You are told when the structure is ready.");
  }
  return (
    <div className="flex flex-col items-center gap-1.5">
      <Button type="button" variant="outline" onClick={() => dialog.current?.showModal()}>Ask for a proposed structure</Button>
      <p role="status" className="text-sm empty:sr-only">{said}</p>
      <ConfirmDialog dialogRef={dialog} title="Ask for a proposed budget structure?" confirmLabel="Yes, propose it" busy={busy} error={error} onConfirm={() => void confirm()}>
        <p className="text-sm">
          Proposes the lines the narrative&apos;s work needs: what each pays for, why, the unit it counts in, and the sentences that describe it.
          It writes no amounts. Each line is marked for the client to provide, except an amount copied from a confirmed fact, such as matching funds.
        </p>
        <p className="mt-2 text-sm">{ASK}</p>
      </ConfirmDialog>
    </div>
  );
}

/** A form for one line: a new one (no `line`), or `line` replaced whole. */
function LineForm({ clientId, budgetId, periods, facts, quotes, line, onSaved }: Ids & Options & { line?: LineView; onSaved: (said: string) => void }) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const close = useCloseCollapsible();
  const [basis, setBasis] = useState<BasisKind>(line?.basisKind ?? "staff_entry");
  const [category, setCategory] = useState<BudgetCategory>(line?.category ?? "personnel");
  const [local, setLocal] = useState<Record<string, string>>({});
  const p = `line-${line?.id ?? "new"}`;
  const err = (field: string) => local[field] ?? fieldErrors[`line.${field}`] ?? null;
  const options = basis === "fact" ? facts : basis === "quote" ? quotes : [];

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formEl = event.currentTarget;
    const f = new FormData(formEl);
    const indirect = category === "indirect";
    const quantityHundredths = hundredthsOf(f.get("quantity"));
    const unitCostCents = hundredthsOf(f.get("unitCost"));
    const indirectRateBp = indirect ? hundredthsOf(f.get("rate")) : null;
    const wrong = { ...(quantityHundredths === undefined && { quantityHundredths: NUMBER }), ...(unitCostCents === undefined && { unitCostCents: "Use dollars and cents, such as 1500 or 1500.50." }),
                    ...(indirectRateBp === undefined && { indirectRateBp: "Use a percent with up to two decimals, such as 10." }) };
    setLocal(wrong);
    if (Object.keys(wrong).length > 0) return formEl.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    const base = f.getAll("base").map(String) as (typeof DIRECT_CATEGORIES)[number][];
    const next: BudgetLineInput = {
      ...(line && { id: line.id, updatedAt: line.updatedAt }),
      period: Number(f.get("period")),
      category,
      description: String(f.get("description") ?? ""),
      quantityUnit: String(f.get("quantityUnit") ?? "").trim() || null, // fix round 1 (I2): set, changed or cleared by a person
      quantityHundredths: quantityHundredths ?? null,
      unitCostCents: unitCostCents ?? null,
      fundingSource: f.get("fundingSource") as FundingSource,
      basisKind: basis,
      basisRefKey: basis === "fact" || basis === "quote" ? String(f.get("basisRefKey") ?? "") : null,
      indirectBaseCategories: indirect && base.length > 0 ? base : null,
      indirectRateBp: indirectRateBp ?? null,
      justification: String(f.get("justification") ?? "").trim() || null,
    };
    if ((await submit(() => saveBudgetLine(clientId, budgetId, next))) === null) return;
    if (!line) {
      formEl.reset();
      setBasis("staff_entry");
      setCategory("personnel");
    }
    onSaved(line ? "Saved." : "Added.");
    close();
  }

  return (
    <form ref={formRef} onSubmit={(event) => void onSubmit(event)} aria-label={line ? `Edit ${line.description}` : "Add a line"} className="flex min-w-0 flex-col gap-3">
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <SelectField label="Category" id={`${p}-category`} name="category" value={category} error={err("category")}
          onChange={(e) => setCategory(e.target.value as BudgetCategory)}>
          {BUDGET_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
        </SelectField>
        <SelectField label="Period" id={`${p}-period`} name="period" defaultValue={line?.period ?? 1} error={err("period")}>
          {Array.from({ length: periods }, (_, i) => <option key={i} value={i + 1}>Period {i + 1}</option>)}
        </SelectField>
      </div>
      <TextField label="What it pays for" id={`${p}-description`} name="description" required maxLength={LINE_DESCRIPTION_MAX} defaultValue={line?.description}
        error={err("description")} />
      <div className="grid min-w-0 gap-3 sm:grid-cols-3">
        <TextField label="Quantity" id={`${p}-quantity`} name="quantity" inputMode="decimal" defaultValue={hundredthsText(line?.quantityHundredths ?? null)}
          error={err("quantityHundredths")} hint="Up to two decimals: 2.5, or 0.25 for a quarter." />
        <TextField label="Counted in" id={`${p}-unit`} name="quantityUnit" maxLength={100} defaultValue={line?.quantityUnit ?? ""}
          error={err("quantityUnit")} hint="What the quantity counts, such as months of effort or trips." />
        <TextField label="Unit cost, in dollars" id={`${p}-unit-cost`} name="unitCost" inputMode="decimal" defaultValue={dollarsText(line?.unitCostCents)}
          error={err("unitCostCents")} hint="The amount is the quantity times the unit cost." />
      </div>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <SelectField label="Paid by" id={`${p}-funding`} name="fundingSource" defaultValue={line?.fundingSource ?? "request"} error={err("fundingSource")}>
          {Object.entries(SOURCE_WORDS).map(([v, w]) => <option key={v} value={v}>{w}</option>)}
        </SelectField>
        <SelectField label="Where the amount comes from" id={`${p}-basis`} name="basisKind" value={basis} error={err("basisKind")}
          onChange={(e) => setBasis(e.target.value as BasisKind)}>
          {BASIS_KINDS.map((b) => <option key={b} value={b}>{BASIS_WORDS[b]}</option>)}
        </SelectField>
      </div>
      {(basis === "fact" || basis === "quote") && (
        options.length > 0 ? (
          <SelectField label={basis === "fact" ? "Which fact" : "Which rule"} id={`${p}-basis-ref`} name="basisRefKey" required
            defaultValue={line?.basisKind === basis ? (line.basisRefKey ?? "") : ""} error={err("basisRefKey")}>
            <option value="" disabled>Choose one</option>
            {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
          </SelectField>
        ) : (
          <p className="text-sm text-warning">{basis === "fact" ? "This research holds no confirmed client fact." : "The funder's documents we read state no budget rule."} Choose another source.</p>
        )
      )}
      {category === "indirect" && (
        <fieldset className="flex min-w-0 flex-col gap-3 rounded-md border p-3">
          <legend className="px-1 text-sm font-medium">Indirect cost base and rate</legend>
          <p className="text-sm text-muted-foreground">
            Name the direct cost categories the rate applies to, and the rate from the funder&apos;s rule or the client&apos;s negotiated rate. Nothing is assumed here.
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-2" aria-describedby={err("indirectBaseCategories") ? `${p}-base-error` : undefined}>
            {DIRECT_CATEGORIES.map((c) => (
              <label key={c} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="base" value={c} defaultChecked={line?.indirectBaseCategories?.includes(c) ?? false} className="size-4 shrink-0" />
                {CATEGORY_LABELS[c]}
              </label>
            ))}
          </div>
          <FormError id={`${p}-base-error`} message={err("indirectBaseCategories")} />
          <TextField label="Rate, in percent" id={`${p}-rate`} name="rate" inputMode="decimal" defaultValue={hundredthsText(line?.indirectRateBp ?? null)}
            error={err("indirectRateBp")} />
        </fieldset>
      )}
      <TextAreaField label="Justification" id={`${p}-justification`} name="justification" maxLength={LINE_JUSTIFICATION_MAX} defaultValue={line?.justification ?? ""}
        error={err("justification")} hint="Why the work needs this cost. It goes into the budget justification." />
      <FormError id={`${p}-error`} message={error} />
      <div>
        <Button type="submit" focusableWhenDisabled disabled={busy}>{busy ? "Saving…" : line ? "Save the line" : "Add the line"}</Button>
      </div>
    </form>
  );
}

/** "Add a line", folded. */
export function AddLine(props: Ids & Options) {
  const [said, setSaid] = useState("");
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Collapsible title="Add a line">
        <LineForm {...props} onSaved={setSaid} />
      </Collapsible>
      <p role="status" className="text-sm empty:sr-only">{said}</p>
    </div>
  );
}

// Which sentences of the narrative explain a line (spec §12.4); [] removes every link.
function LinkForm({ clientId, line, sections, onSaved }: { clientId: number; line: LineView; sections: SentenceOption[]; onSaved: (said: string) => void }) {
  const { busy, error, submit } = useSubmit();
  const close = useCloseCollapsible();
  const linked = new Set(line.links.map((k) => `${k.sectionId}:${k.sentenceId}`));
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const links = new FormData(event.currentTarget).getAll("link").map((v) => {
      const [sectionId, sentenceId] = String(v).split(":").map(Number);
      return { sectionId: sectionId!, sentenceId: sentenceId! };
    });
    if ((await submit(() => setBudgetLinks(clientId, line.id, links))) === null) return;
    onSaved(links.length === 0 ? "Links removed." : "Links saved.");
    close();
  }
  if (sections.length === 0) {
    return <p className="text-sm text-muted-foreground">No section has text yet. Write the narrative first, or note at confirmation that the budget justification explains this line.</p>;
  }
  return (
    <form onSubmit={(event) => void onSubmit(event)} aria-label={`Link ${line.description} to the narrative`} className="flex min-w-0 flex-col gap-3">
      <p className="text-sm text-muted-foreground">Tick the sentences that describe the work this line pays for.</p>
      {sections.map((s) => (
        <fieldset key={s.sectionId} className="flex min-w-0 flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{s.sectionTitle}</legend>
          {s.sentences.map((x) => (
            <label key={x.id} className="flex min-w-0 items-start gap-2 text-sm">
              <input type="checkbox" name="link" value={`${s.sectionId}:${x.id}`} defaultChecked={linked.has(`${s.sectionId}:${x.id}`)} className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0 max-w-[70ch] [overflow-wrap:anywhere]">Sentence {x.n}: {x.text}</span>
            </label>
          ))}
        </fieldset>
      ))}
      <FormError id={`line-${line.id}-links-error`} message={error} />
      <div>
        <Button type="submit" variant="outline" focusableWhenDisabled disabled={busy}>{busy ? "Saving…" : "Save the links"}</Button>
      </div>
    </form>
  );
}

function RemoveLine({ clientId, line }: { clientId: number; line: LineView }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { busy, error, submit } = useSubmit();
  return (
    <>
      <Button type="button" variant="ghost" size="sm" aria-label={`Remove ${line.description}`} onClick={() => dialog.current?.showModal()}>Remove</Button>
      <ConfirmDialog dialogRef={dialog} title="Remove this line?" confirmLabel="Yes, remove it" busy={busy} error={error}
        onConfirm={() => void submit(() => removeBudgetLine(clientId, line.id)).then((done) => done && dialog.current?.close())}>
        <p className="text-sm [overflow-wrap:anywhere]">{line.description}. Its links go with it, and any sentence citing it loses that source.</p>
      </ConfirmDialog>
    </>
  );
}

/** One line: what it pays for, its arithmetic and amount, where the amount comes from, and its edit, link and remove controls. */
export function LineItem({ clientId, budgetId, line, sections, editable, ...options }: Ids & Options & { line: LineView; sections: SentenceOption[]; editable: boolean }) {
  const [said, setSaid] = useState("");
  const missing = line.amountCents === null || line.basisKind === "client_to_provide";
  const quantity = line.quantityHundredths === null ? null : `${(line.quantityHundredths / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}${line.quantityUnit ? ` ${line.quantityUnit}` : ""}`;
  const arithmetic = [quantity ?? (line.quantityUnit ? `Quantity in ${line.quantityUnit} to come` : null),
                      line.unitCostCents === null ? null : `at ${formatMoney(line.unitCostCents)}`].filter(Boolean).join(" ");
  return (
    <li className="flex min-w-0 flex-col gap-2 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="font-medium [overflow-wrap:anywhere]">{line.description}</p>
          {arithmetic && <p className="meta tabular-nums">{arithmetic}</p>}
        </div>
        <p className={`shrink-0 text-right tabular-nums ${line.amountCents === null ? "text-sm text-muted-foreground" : "font-medium"}`}>
          {line.amountCents === null ? "No amount yet" : formatMoney(line.amountCents)}
        </p>
      </div>
      <div className="flex min-w-0 flex-wrap gap-1.5">
        {missing ? <Chip tone="warning">{line.basisKind === "client_to_provide" ? "For the client to provide" : "Needs an amount"}</Chip>
          : <Chip>{line.basisKind === "staff_entry" ? "Staff entry" : (line.basisLabel ?? "Cited source")}</Chip>}
        {line.fundingSource === "cost_share" && <Chip tone="info">Cost share</Chip>}
        {!line.explained && <Chip tone="warning">Not explained in the narrative</Chip>}
        {line.proposed && <Chip>Proposed</Chip>}
      </div>
      {line.justification && <p className="max-w-[70ch] text-sm text-muted-foreground [overflow-wrap:anywhere]">{line.justification}</p>}
      {editable && (
        <div className="flex min-w-0 flex-col gap-2 text-sm">
          <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
            <Collapsible flat title="Edit" label={`Edit ${line.description}`}>
              <LineForm clientId={clientId} budgetId={budgetId} line={line} onSaved={setSaid} {...options} />
            </Collapsible>
            <Collapsible flat title="Link to the narrative" label={`Link to the narrative: ${line.description}`}>
              <LinkForm clientId={clientId} line={line} sections={sections} onSaved={setSaid} />
            </Collapsible>
            <RemoveLine clientId={clientId} line={line} />
          </div>
        </div>
      )}
      <p role="status" className="text-sm empty:sr-only">{said}</p>
    </li>
  );
}

/** "Confirm budget" (spec §12.5): the refusals GR107 and GR108 come back in their own words; each line no sentence explains takes a note. */
export function ConfirmBudget({ clientId, budgetId, unexplained }: Ids & { unexplained: { id: number; description: string }[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { busy, error, submit } = useSubmit();
  const [notes, setNotes] = useState<Record<number, string>>({});
  const titleId = useId();
  async function confirm() {
    const given = unexplained.flatMap((l) => (notes[l.id]?.trim() ? [{ lineId: l.id, note: notes[l.id]!.trim() }] : []));
    if ((await submit(() => confirmBudget(clientId, budgetId, given))) !== null) dialog.current?.close();
  }
  return (
    <>
      <Button type="button" onClick={() => dialog.current?.showModal()}>Confirm budget</Button>
      <ConfirmDialog dialogRef={dialog} title="Confirm the budget?" confirmLabel="Confirm budget" busy={busy} error={error} onConfirm={() => void confirm()}>
        <p className="text-sm">Confirming checks that every line has an amount and where it comes from, and that the total request is inside the award range the funder states.</p>
        {unexplained.length > 0 && (
          <div className="mt-3 flex flex-col gap-3" aria-labelledby={titleId}>
            <p id={titleId} className="text-sm">
              The narrative does not explain these lines. Link each one to a sentence, or say here how the budget justification explains it
              (explained in the budget justification only).
            </p>
            {unexplained.map((l) => (
              <TextAreaField key={l.id} label={`Note for “${l.description}”`} id={`note-${l.id}`} maxLength={1000} value={notes[l.id] ?? ""}
                hint="10 characters or more." onChange={(e) => setNotes((n) => ({ ...n, [l.id]: e.target.value }))} />
            ))}
          </div>
        )}
      </ConfirmDialog>
    </>
  );
}
