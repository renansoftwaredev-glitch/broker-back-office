"use client";

import { CircleDashed, RefreshCw, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useState } from "react";
import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { saveReadinessInputs } from "@/lib/actions/readiness";
import { dayWords } from "@/lib/format";
import {
  type Dated, HOW_TO_FIX, INPUT_ITEMS, type Lane, laneText, READINESS_LABEL, READINESS_WORDS as W, type ReadinessInputs, type ReadinessLane,
} from "@/lib/funding/readiness";

/** Where an item the inputs do not hold is fixed on the page that shows the card ("Documents for the lender" → the deal's Documents; a
 *  `#panel-<key>` link opens the page header's panel of that key, such as Edit deal). Without one, the card says how to fix it. */
export type ReadinessFixes = Record<string, { label: string; href: string }>;

type Result = { personal: Lane; business: Lane };
type Personal = NonNullable<ReadinessInputs["personal"]>;
type Business = NonNullable<ReadinessInputs["business"]>;
type Kind = "percent" | "count" | "number" | "date" | "yesno";
type Field<K> = { key: K; label: string; kind: Kind };

// The form's inputs, in the card's order. Percentages are typed as 0 to 100 and stored as a share (0 to 1).
const PERSONAL: Field<Exclude<keyof Personal, "score">>[] = [
  { key: "total_utilization", label: "Total utilization (%)", kind: "percent" },
  { key: "max_card_utilization", label: "Highest card utilization (%)", kind: "percent" },
  { key: "open_negative_items", label: "Open late or collection items", kind: "count" },
  { key: "report_reviewed_on", label: "Report reviewed on", kind: "date" },
  { key: "open_errors", label: "Open errors on the report", kind: "count" },
  { key: "hard_inquiries_12m", label: "Hard inquiries in the last 12 months", kind: "count" },
  { key: "recent_accounts", label: "Accounts opened recently", kind: "count" },
];
const BUSINESS: Field<keyof Business>[] = [
  { key: "entity", label: "Business entity formed", kind: "yesno" },
  { key: "ein", label: "EIN issued", kind: "yesno" },
  { key: "bank_account", label: "Business bank account open", kind: "yesno" },
  { key: "address_phone_consistent", label: "Address and phone consistent everywhere", kind: "yesno" },
  { key: "duns_issued", label: "D-U-N-S number issued", kind: "yesno" },
  { key: "payments_past_terms", label: "Payments past terms", kind: "count" },
  { key: "years_in_business", label: "Years in business", kind: "number" },
];
const SCORE_BUREAUS = ["Experian", "Equifax", "TransUnion"];
// the yes/no selects' "Clear the saved value" option
const CLEAR = "clear";

// What a saved input reads as in its field's hint.
function savedText(kind: Kind, input: Dated<unknown> | null | undefined): string {
  if (!input) return "Not entered yet";
  const value = input.value;
  // a date input is its own date (the report review)
  if (kind === "date") return `Saved: ${dayWords(String(value))}`;
  const text = kind === "percent" ? `${Math.round(Number(value) * 1000) / 10}%` : kind === "yesno" ? (value ? "Yes" : "No") : String(value);
  return `Saved: ${text} (as of ${dayWords(input.as_of)})`;
}

// The typed text as the value the checklist stores; text that is not a number goes as typed, so the server names the field in error.
function valueOf(kind: Kind, text: string): unknown {
  if (kind === "date" || text === "") return text; // a blank score is not 0
  if (kind === "yesno") return text === "yes";
  const n = Number(text.replace(/[%,\s]/g, ""));
  if (!Number.isFinite(n)) return text;
  return kind === "percent" ? n / 100 : n;
}

// The funding-readiness checklist of one contact (Funding Task 15, spec §8): the label first, then each lane as "N of M ready" with a bar
// that shows the same count (Task 98-3e), its blockers as rows with where to fix each one (the inputs below, or `fixes` on the page), the
// inputs not judged yet, the ones that need a refresh and the ones shown without a pass or fail. Counts and words only, never a score.
// `lanes` picks the lanes shown, and the inputs asked for: a business funding deal shows the business lane only (Task 36).
export function ReadinessCard({ clientId, contactId, today, result, inputs, lanes = ["personal", "business"], fixes = {} }: {
  clientId: number;
  contactId: number;
  today: string;
  result: Result;
  inputs: ReadinessInputs;
  lanes?: readonly ReadinessLane[];
  fixes?: ReadinessFixes;
}) {
  const p = `readiness-${contactId}`;
  // a blocker the inputs hold opens the inputs form and puts focus in its first field
  const openInputs = () => {
    const details = document.getElementById(`${p}-inputs`)?.querySelector("details");
    if (!details) return;
    details.open = true;
    details.querySelector<HTMLElement>("input:not([type=hidden]), select")?.focus();
  };
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">{READINESS_LABEL}</p>
      {lanes.includes("personal") && <LaneView id={`${p}-personal`} name="Personal" lane={result.personal} fixes={fixes} openInputs={openInputs} />}
      {lanes.includes("business") && <LaneView id={`${p}-business`} name="Business" lane={result.business} fixes={fixes} openInputs={openInputs} />}
      <div id={`${p}-inputs`}>
        <Collapsible flat title={W.update}>
          <ReadinessForm clientId={clientId} contactId={contactId} today={today} inputs={inputs} lanes={lanes} />
        </Collapsible>
      </div>
    </div>
  );
}

const ROW = "flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-3 py-2";
const LINK = "rounded-sm text-sm whitespace-nowrap underline underline-offset-4 hover:no-underline";

function LaneView({ id, name, lane, fixes, openInputs }: { id: string; name: string; lane: Lane; fixes: ReadinessFixes; openInputs: () => void }) {
  const update = (
    <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={openInputs}>
      {W.updateShort}
    </Button>
  );
  // Task 98-3 review m1: every item that blocks or waits has its way to be fixed: the inputs below, a link the page gives (a page fragment
  // stays a plain link, so a #panel- link reaches the header), else a How to fix line under its words.
  const fix = (item: string): { action: ReactNode; how: string | null } => {
    if (INPUT_ITEMS.includes(item)) return { action: update, how: null };
    const to = fixes[item];
    if (to)
      return {
        action: to.href.startsWith("#") ? <a href={to.href} className={LINK}>{to.label}</a> : <AppLink href={to.href} className="text-sm whitespace-nowrap">{to.label}</AppLink>,
        how: null,
      };
    return { action: null, how: HOW_TO_FIX[item] ?? null };
  };
  const row = (key: string, text: ReactNode, item: string, icon: ReactNode, muted: boolean) => {
    const { action, how } = fix(item);
    return (
      <li key={key} className={ROW}>
        <span className={`flex min-w-0 flex-1 items-start gap-2 break-words ${muted ? "text-muted-foreground" : ""}`}>
          {icon}
          <span className="flex min-w-0 flex-col">
            {text}
            {how && <span className="meta">{`${W.howToFix} ${how}`}</span>}
          </span>
        </span>
        {action}
      </li>
    );
  };
  const notYetIcon = <CircleDashed aria-hidden="true" className="mt-0.5 size-4 shrink-0" />;
  const share = lane.total === 0 ? 0 : lane.ready / lane.total;
  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-2.5">
      <div className="flex flex-col gap-1.5">
        <h3 id={`${id}-heading`} className="font-semibold">
          {laneText(name, lane)}
        </h3>
        {/* the heading says the count in words; the bar shows the same count */}
        <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-secondary">
          <div className="h-full rounded-full bg-success" style={{ width: `${Math.round(share * 100)}%` }} />
        </div>
      </div>
      {lane.blockers.length > 0 && (
        <div className="flex flex-col gap-1">
          <h4 id={`${id}-blockers`} className="text-sm font-medium">{W.blockers}</h4>
          <ul aria-labelledby={`${id}-blockers`} className="divide-y rounded-md border text-sm">
            {lane.blockers.map((text, i) =>
              row(text, <span data-slot="blocker">{text}</span>, lane.blockedBy[i] ?? "", <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />, false),
            )}
          </ul>
        </div>
      )}
      {lane.notYet.length > 0 && (
        <div className="flex flex-col gap-1">
          <h4 id={`${id}-not-yet`} className="text-sm font-medium">{W.notYet}</h4>
          <ul aria-labelledby={`${id}-not-yet`} className="divide-y rounded-md border text-sm">
            {lane.notYet.map((text, i) => row(text, text, lane.notYetBy[i] ?? "", notYetIcon, true))}
          </ul>
        </div>
      )}
      {lane.stale.length > 0 && (
        <div className="flex flex-col gap-1">
          <h4 id={`${id}-stale`} className="text-sm font-medium">{W.stale}</h4>
          {/* every input that needs a refresh is one of the card's own inputs */}
          <ul aria-labelledby={`${id}-stale`} className="divide-y rounded-md border text-sm">
            {lane.stale.map((text) => (
              <li key={text} className={ROW}>
                <span className="flex min-w-0 flex-1 items-start gap-2 break-words text-muted-foreground">
                  <RefreshCw aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  {text}
                </span>
                {update}
              </li>
            ))}
          </ul>
        </div>
      )}
      {lane.shown.length > 0 && (
        <div className="flex flex-col gap-1">
          <h4 id={`${id}-shown`} className="text-sm font-medium">{W.shown}</h4>
          <ul aria-labelledby={`${id}-shown`} className="flex list-disc flex-col gap-0.5 pl-5 text-sm">
            {lane.shown.map((s) => (
              <li key={s.label} className="break-words">{`${s.label}: ${s.value}`}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function ReadinessForm({ clientId, contactId, today, inputs, lanes }: { clientId: number; contactId: number; today: string; inputs: ReadinessInputs; lanes: readonly ReadinessLane[] }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const p = `readiness-${contactId}-`;
  const personal = inputs.personal ?? {};
  const business = inputs.business ?? {};
  const asOfError = Object.entries(fieldErrors).find(([key]) => key === "as_of" || key.endsWith(".as_of"))?.[1] ?? null;
  const errorFor = (path: string) => fieldErrors[`inputs.${path}`] ?? null;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(`${p}${name}`) ?? "").trim();
    const as_of = text("as_of");
    // A blank field is left out, so it keeps its saved value; "Clear the saved value" sends null. The report review is dated by itself.
    const cleared = (name: string) => data.get(`${p}${name}-clear`) === "on" || text(name) === CLEAR;
    const entries = (lane: string, fields: Field<string>[]) =>
      Object.fromEntries(
        fields.flatMap(({ key, kind }): [string, Dated<unknown> | null][] => {
          const typed = text(`${lane}-${key}`);
          if (cleared(`${lane}-${key}`)) return [[key, null]];
          return typed ? [[key, { value: valueOf(kind, typed), as_of: kind === "date" ? typed : as_of }]] : [];
        }),
      );
    const score = ["score", "score_bureau", "score_model"].map((name) => text(`personal-${name}`));
    const entered = {
      personal: {
        ...entries("personal", PERSONAL),
        ...(cleared("personal-score")
          ? { score: null }
          : score.some(Boolean)
            ? { score: { value: { score: valueOf("count", score[0]!), bureau: score[1], model: score[2] }, as_of } }
            : {}),
      },
      business: entries("business", BUSINESS),
    };
    setStatus("");
    if (!(await submit(() => saveReadinessInputs({ client_id: clientId, contact_id: contactId, inputs: entered })))) return;
    form.reset();
    setStatus(W.saved);
    router.refresh();
  }

  // A box that clears a saved number or date, shown only when one is saved. Its name also says which field it clears.
  const clearBox = (id: string, label: string) => (
    <label className="inline-flex min-h-8 items-center gap-2 text-sm">
      <input type="checkbox" name={`${id}-clear`} className="size-4 shrink-0 accent-primary" />
      {W.clear}
      <span className="sr-only"> of {label}</span>
    </label>
  );
  const field = (lane: "personal" | "business", { key, label, kind }: Field<string>, saved: Dated<unknown> | null | undefined) => {
    const props = { label, id: `${p}${lane}-${key}`, error: errorFor(`${lane}.${key}.value`), hint: savedText(kind, saved) };
    if (kind === "yesno")
      return (
        <SelectField key={key} {...props} defaultValue="">
          <option value="">Leave as is</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
          {saved && <option value={CLEAR}>{W.clear}</option>}
        </SelectField>
      );
    return (
      <div key={key} className="flex min-w-0 flex-col gap-1">
        {kind === "date" ? <TextField {...props} type="date" max={today} /> : <TextField {...props} inputMode={kind === "count" ? "numeric" : "decimal"} />}
        {saved && clearBox(props.id, label)}
      </div>
    );
  };

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="@container flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{W.updateHint}</p>
      <TextField label={W.asOf} type="date" id={`${p}as_of`} defaultValue={today} max={today} error={asOfError} />
      {lanes.includes("personal") && (
        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="mb-2 text-sm font-medium">Personal</legend>
          <div className="grid gap-3 @lg:grid-cols-2">
            {PERSONAL.map((f) => field("personal", f, personal[f.key]))}
            <div className="flex min-w-0 flex-col gap-1">
              <TextField
                label="Score"
                id={`${p}personal-score`}
                inputMode="numeric"
                error={errorFor("personal.score.value.score")}
                hint={personal.score ? `Saved: ${personal.score.value.score}, ${personal.score.value.bureau}, ${personal.score.value.model} (as of ${dayWords(personal.score.as_of)})` : "Not entered yet"}
              />
              {personal.score && clearBox(`${p}personal-score`, "Score")}
            </div>
            <SelectField label="Score bureau" id={`${p}personal-score_bureau`} defaultValue="" error={errorFor("personal.score.value.bureau")}>
              <option value="">Choose a bureau</option>
              {SCORE_BUREAUS.map((bureau) => (
                <option key={bureau} value={bureau}>
                  {bureau}
                </option>
              ))}
            </SelectField>
            <TextField label="Score model" id={`${p}personal-score_model`} maxLength={40} hint="For example: FICO 8" error={errorFor("personal.score.value.model")} />
          </div>
        </fieldset>
      )}
      {lanes.includes("business") && (
        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="mb-2 text-sm font-medium">Business</legend>
          <div className="grid gap-3 @lg:grid-cols-2">{BUSINESS.map((f) => field("business", f, business[f.key]))}</div>
        </fieldset>
      )}
      <FormError id={`${p}error`} message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          {W.save}
        </Button>
      </div>
    </form>
  );
}
