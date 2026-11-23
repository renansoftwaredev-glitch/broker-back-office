"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { useActionStatus } from "@/components/action-status";
import { AppLink } from "@/components/app-link";
import { FocusedError } from "@/components/focused-error";
import { Termed } from "@/components/grants/term-tip";
import { SelectField, TextAreaField, TextField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { retireProgram, verifyProgram } from "@/lib/actions/grant-programs";
import { TERM_TOOLTIPS } from "@/lib/grants/guide/words";
import { DEADLINE_KIND_WORDS, EXPENSE_WORDS, PAYMENT_WORDS, PROVIDER_WORDS, WINDOW_WORDS } from "@/lib/grants/program-words";

// Phase 3 Task 44 (spec §12.4, §13.1; task-44-carries.md carry 5): the verification screen's checklist. The seven steps are the spec's own
// words, each with the fields it asks for; the one primary action is Save. No model reads the page: staff paste each sentence. Save records the
// check (verifyProgram), then lands in the queue, whose status line says what happens next (the page-level status line, said for the queue).
// The database decides what Open needs and refuses it in GR039's words, writing nothing.
const CHECKLIST = [
  "Open the official page: the program owner's own site. An aggregator, an SBDC page or a news article does not count.",
  "Find the sentence that says applications are open, or the dates. Paste it exactly.",
  "Find who may apply. Paste the sentence that covers for-profit businesses.",
  "Fill only the limits the program states. Leave the rest blank: blank means \"not stated\".",
  "If the page disagrees with itself, or says \"until funds are exhausted\" without saying funds remain, call or email the program office. Record who answered and when. Until then choose Unverifiable, or keep \"Funds limited\" ticked.",
  "Tick the expense types the program names, and paste those words.",
  "Save. An owner or admin approves it.",
] as const;

// FR-3 (L51): each quote field says its limit (spec: 30 words for a state or local page) before anything is typed; GR054 says the same
const QUOTE_HINT = "Up to 30 words. Paste the part that says this.";
const STATUSES = [["open", "Open"], ["upcoming", "Upcoming: not open yet"], ["closed", "Closed"], ["unverifiable", "Unverifiable: I could not confirm it"]] as const;
const FIELDS = ["status_set", "official_url", "quote", "quote_url", "seen_on", "open_date", "close_date", "for_profit_quote", "for_profit_url", "award_floor", "award_ceiling",
  "payment_basis", "window_type", "deadline_kind", "reapply_limit", "approved_provider_required", "provider_list_url", "quotes_required", "funds_quote", "contact_note",
  "expense_quote", "excluded_quote"];

export type ProgramValues = {
  official_url: string; open_date: string; close_date: string; rolling: boolean; award_floor: string; award_ceiling: string; payment_basis: string; window_type: string;
  deadline_kind: string; reapply_limit: string; approved_provider_required: string; provider_list_url: string; quotes_required: string; funds_limited: boolean;
  funds_quote: string; eligible_expense_types: string[]; expense_quote: string; excluded_expense_types: string[]; excluded_quote: string; coverage: string;
};

function Step({ n, children }: { n: number; children?: ReactNode }) {
  return (
    <li className="card flex min-w-0 flex-col gap-4 p-5 max-md:p-4">
      <p className="flex items-start gap-3 font-medium">
        <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-secondary text-sm text-secondary-foreground">{n}</span>
        <span className="min-w-0 pt-0.5"><Termed text={CHECKLIST[n - 1]!} terms={TERM_TOOLTIPS} /></span>
      </p>
      {children && <div className="flex min-w-0 flex-col gap-4 md:pl-10">{children}</div>}
    </li>
  );
}

function Choices({ legend, name, words, checked }: { legend: string; name: string; words: Readonly<Record<string, string>>; checked: readonly string[] }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-1">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      <div className="grid grid-cols-2 gap-x-4">
        {Object.entries(words).map(([value, label]) => (
          <label key={value} className="flex min-h-8 items-center gap-2 text-sm">
            <input type="checkbox" name={name} value={value} defaultChecked={checked.includes(value)} className="size-4 shrink-0" />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const options = (words: Readonly<Record<string, string>>) => Object.entries(words).map(([value, label]) => <option key={value} value={value}>{label}</option>);

// `requirementsHref`: the grant's requirement review, where its rules (place, size, industry) are written; none yet for a lead (fix round 1, M-5)
export function ProgramVerifyForm({ clientId, target, title, values, today, queueHref, requirementsHref }: {
  clientId: number; target: { candidate_id: number } | { opportunity_id: number }; title: string; values: ProgramValues; today: string; queueHref: string;
  requirementsHref?: string;
}) {
  const router = useRouter();
  const uid = useId();
  const id = (name: string) => `${uid}${name}`;
  const say = useActionStatus();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [rolling, setRolling] = useState(values.rolling);
  const [status, setStatus] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const get = (name: string) => String(form.get(id(name)) ?? "");
    const all = (name: string) => form.getAll(id(name)).map(String) as "software"[]; // checked by the action
    const saved = await submit(() => verifyProgram({
      client_id: clientId, ...target, status_set: status as "open", official_url: get("official_url"), quote: get("quote"), quote_url: get("quote_url"),
      seen_on: get("seen_on"), open_date: get("open_date"), close_date: rolling ? "" : get("close_date"), rolling, stored_close_date: values.close_date || null,
      for_profit_quote: get("for_profit_quote"), for_profit_url: get("for_profit_url"), award_floor: get("award_floor"), award_ceiling: get("award_ceiling"),
      payment_basis: get("payment_basis") as "not_stated", window_type: get("window_type") as "not_stated", deadline_kind: get("deadline_kind") as "not_stated",
      reapply_limit: get("reapply_limit"), approved_provider_required: get("approved_provider_required") as "not_stated", provider_list_url: get("provider_list_url"),
      quotes_required: get("quotes_required"), funds_limited: form.get(id("funds_limited")) === "on", funds_quote: get("funds_quote"), contact_note: get("contact_note"),
      eligible_expense_types: all("eligible"), expense_quote: get("expense_quote"), excluded_expense_types: all("excluded"), excluded_quote: get("excluded_quote"),
      coverage: values.coverage as "",
    }), true);
    if (!saved) return;
    say?.(status !== "unverifiable"
      ? `Saved the check of ${title}. It waits for an owner or admin to approve it on Review before the Grant Finder shows it as checked.`
      : "candidate_id" in target
        ? `Saved what you tried on ${title}. Try again within 30 days; a lead is dismissed after its third try.`
        : `Saved what you tried on ${title}. It shows as Unverified until someone checks its official page again.`, queueHref);
    router.push(queueHref);
  }

  const others = Object.entries(fieldErrors).filter(([key]) => !FIELDS.includes(key)).map(([, words]) => words);
  const err = (name: string) => fieldErrors[name];
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex min-w-0 flex-col gap-6">
      <ol aria-label="The seven checks" className="flex min-w-0 flex-col gap-4">
        <Step n={1}>
          <TextField label="Official page (https)" id={id("official_url")} type="url" autoComplete="off" required defaultValue={values.official_url} error={err("official_url")} />
        </Step>
        <Step n={2}>
          <fieldset className="flex min-w-0 flex-col gap-1" aria-describedby={err("status_set") ? `${id("status_set")}-error` : undefined}>
            <legend className="mb-1 text-sm font-medium">What the page shows</legend>
            {STATUSES.map(([value, label]) => (
              <label key={value} className="flex min-h-8 items-center gap-2 text-sm">
                <input type="radio" name={id("status_set")} value={value} checked={status === value} onChange={() => setStatus(value)} className="size-4 shrink-0" />
                {label}
              </label>
            ))}
            {err("status_set") && <p id={`${id("status_set")}-error`} className="text-sm text-destructive">{err("status_set")}</p>}
          </fieldset>
          {status === "unverifiable" && (
            <p className="text-sm text-muted-foreground">Only what you tried is kept: the page below, the day you saw it and the note in step 5. The program stays off the Grant Finder&apos;s Open list.</p>
          )}
          <TextAreaField label="The sentence, pasted exactly" id={id("quote")} maxLength={2000} error={err("quote")}
            hint={QUOTE_HINT} />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Page with that sentence (optional)" id={id("quote_url")} type="url" autoComplete="off" error={err("quote_url")}
              hint="Leave blank when it is the official page. For Open it must be on the official page's own site." />
            <TextField label="The day you saw it" id={id("seen_on")} type="date" max={today} defaultValue={today} error={err("seen_on")} />
            <TextField label="Opens (optional)" id={id("open_date")} type="date" defaultValue={values.open_date} error={err("open_date")} />
            <TextField label="Closes" id={id("close_date")} type="date" defaultValue={values.close_date} disabled={rolling} error={err("close_date")} />
          </div>
          <label className="flex min-h-8 items-center gap-2 text-sm">
            <input type="checkbox" checked={rolling} onChange={(event) => setRolling(event.target.checked)} className="size-4 shrink-0" />
            Rolling: the page states no close date
          </label>
        </Step>
        <Step n={3}>
          <TextAreaField label="The sentence on who may apply" id={id("for_profit_quote")} maxLength={2000} error={err("for_profit_quote")}
            hint={`${QUOTE_HINT} It is the one that covers for-profit businesses.`} />
          <TextField label="Page with the for-profit sentence (optional)" id={id("for_profit_url")} type="url" autoComplete="off" error={err("for_profit_url")}
            hint="Leave blank when it is the official page." />
        </Step>
        <Step n={4}>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Smallest award" id={id("award_floor")} inputMode="decimal" autoComplete="off" defaultValue={values.award_floor} error={err("award_floor")} />
            <TextField label="Largest award" id={id("award_ceiling")} inputMode="decimal" autoComplete="off" defaultValue={values.award_ceiling} error={err("award_ceiling")} />
            <SelectField label="How it pays" id={id("payment_basis")} defaultValue={values.payment_basis} error={err("payment_basis")}>{options(PAYMENT_WORDS)}</SelectField>
            <SelectField label="When it takes applications" id={id("window_type")} defaultValue={values.window_type} error={err("window_type")}>{options(WINDOW_WORDS)}</SelectField>
            <SelectField label="What is due first" id={id("deadline_kind")} defaultValue={values.deadline_kind} error={err("deadline_kind")}>{options(DEADLINE_KIND_WORDS)}</SelectField>
            <TextField label="Awards one business may get" id={id("reapply_limit")} inputMode="numeric" autoComplete="off" defaultValue={values.reapply_limit} error={err("reapply_limit")} />
            <SelectField label="Only from approved providers" id={id("approved_provider_required")} defaultValue={values.approved_provider_required} error={err("approved_provider_required")}>
              {options(PROVIDER_WORDS)}
            </SelectField>
            <TextField label="The approved provider list (https)" id={id("provider_list_url")} type="url" autoComplete="off" defaultValue={values.provider_list_url} error={err("provider_list_url")} />
            <TextField label="Quotes from other vendors required" id={id("quotes_required")} inputMode="numeric" autoComplete="off" defaultValue={values.quotes_required} error={err("quotes_required")} />
          </div>
          {requirementsHref ? (
            <p className="text-sm text-muted-foreground">
              Limits on place, size or industry are rules: write them on <AppLink href={requirementsHref}>the grant&apos;s requirement review</AppLink>.
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">Limits on place, size or industry are rules: write them on the grant&apos;s requirement review once this check is saved.</p>
          )}
        </Step>
        <Step n={5}>
          <label className="flex min-h-8 items-start gap-2 text-sm">
            <input type="checkbox" name={id("funds_limited")} defaultChecked={values.funds_limited} className="mt-0.5 size-4 shrink-0" />
            Funds limited: the page says &ldquo;until funds are exhausted&rdquo;, or first come, first served
          </label>
          <TextAreaField label="The program's words on its funds" id={id("funds_quote")} maxLength={2000} defaultValue={values.funds_quote} error={err("funds_quote")}
            hint={`${QUOTE_HINT} Needed while Funds limited is ticked.`} />
          <TextAreaField label="Who at the program office answered, and when (optional)" id={id("contact_note")} maxLength={2000} error={err("contact_note")}
            hint="Such as: Dana at the program office, by phone on March 3: funds remain. Everyone in your agency reads it, so leave out customers' names." />
        </Step>
        <Step n={6}>
          <Choices legend="Expense types it pays for" name={id("eligible")} words={EXPENSE_WORDS} checked={values.eligible_expense_types} />
          <TextAreaField label="Its words on what it pays for (optional)" id={id("expense_quote")} maxLength={2000} defaultValue={values.expense_quote} error={err("expense_quote")} hint={QUOTE_HINT} />
          <Choices legend="Expense types it does not pay for" name={id("excluded")} words={EXPENSE_WORDS} checked={values.excluded_expense_types} />
          <TextAreaField label="Its words on what it does not pay for (optional)" id={id("excluded_quote")} maxLength={2000} defaultValue={values.excluded_quote} error={err("excluded_quote")} hint={QUOTE_HINT} />
        </Step>
        <Step n={7}>
          <FocusedError id={id("error")} message={error ? [error, ...others].join(" ") : null} />
          <div>
            <Button type="submit" focusableWhenDisabled disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
          </div>
        </Step>
      </ol>
    </form>
  );
}

// A program whose official page says it ended, or now leads elsewhere (spec §12.3 Retired): it shows Closed, with no re-check. Not the screen's
// primary action: an outline button inside a disclosure.
export function ProgramRetire({ clientId, opportunityId, title }: { clientId: number; opportunityId: number; title: string }) {
  const uid = useId();
  const say = useActionStatus();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function retire() {
    if (busy || !formRef.current) return;
    const reason = String(new FormData(formRef.current).get(`${uid}reason`) ?? "");
    if ((await submit(() => retireProgram({ client_id: clientId, opportunity_id: opportunityId, reason }))) === null) return;
    say?.(`Retired ${title}. It shows as Closed, with no re-check.`);
  }

  return (
    <form ref={formRef} method="post" onSubmit={(event) => event.preventDefault()} noValidate className="flex flex-col gap-3">
      <TextAreaField label="Why it ended" id={`${uid}reason`} maxLength={1000} error={fieldErrors.reason}
        hint="The page's own words, or where its address now leads." />
      <FocusedError id={`${uid}error`} message={Object.keys(fieldErrors).length > 0 ? null : error} />
      <div>
        <Button type="button" variant="outline" size="sm" focusableWhenDisabled disabled={busy} onClick={() => void retire()}>Retire it</Button>
      </div>
    </form>
  );
}
