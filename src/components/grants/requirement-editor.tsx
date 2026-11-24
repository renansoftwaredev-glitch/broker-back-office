"use client";

import { type FormEvent, type ReactNode, useId, useState } from "react";
import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { Section } from "@/components/contact-sections";
import { FocusedError } from "@/components/focused-error";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { approveRequirementReview, decideRule, saveRequirementReview } from "@/lib/actions/grant-reviews";
import { APPLICANT_CODES } from "@/lib/grants/codes";
import type { RequirementKind } from "@/lib/grants/eligibility/types";
import { COUNT_PERIODS, KIND_WORDS, listedCodes, RULE_KINDS, sizeNote } from "@/lib/grants/rule-form";
import { DEADLINE_ZONES, deadlineMismatch } from "@/lib/grants/time";
import { FLAG_PARTS } from "@/lib/grants/wizard";
import { ReviewSources, type SourceItem } from "./review-sources";
import { TermTip } from "./term-tip";
import { TestDataTag } from "./test-data-note";

// The requirement review (grant spec §7.1, §9.8; R2, F2; rulings T19-a, T19-b, T19-c, T19-d, T19-g, T22-a, T22-b). Any member of the agency
// prepares it: the sources to read (ReviewSources), the funder's eligibility text sentence by sentence, each turned into a rule or marked "no
// requirement" (its quote is saved), the funder's stated deadline and a note. A sentence a rule of the agency already quotes shows that rule
// and its state; a rejected rule shows the note its author reads, and the sentence is open again. A requirement another source states (the
// funding announcement, an attachment, the linked page) is added under "Requirements in the other sources", quoted from the source it names
// (fix wave A, F-A2). Saving adds the new rules (pending until an owner or admin decides each) and saves the review, which then waits for
// approval; the database decides whether it is complete. A stated deadline on another day than the record's close date warns (Minor 8).
// RuleQueue and ReviewQueue are the owner's and admin's decisions, here and on the Review page; RuleQueue also holds the rules drafted from
// the funder research (Task 26b), each labelled with its document and page.

export type SentenceItem = {
  quote: string;
  resolution: "open" | "none" | "existing";
  rules: { id: number; summary: string; state: string }[];
  rejected: { id: number; summary: string; note: string | null }[];
};
export type Deadline = { date: string; time: string; tz: string; quote: string; url: string };
// a staff rule that quotes no sentence of the eligibility text: a requirement from another source (F-A2)
export type ExtraItem = { id: number; quote: string; summary: string; state: string; section: string | null; rejectedNote: string | null; rejected: boolean };
type Resolution = "open" | "rule" | "none";

const RESOLUTIONS: readonly [Resolution, string][] = [["open", "Not resolved yet"], ["rule", "It sets a rule"], ["none", "No requirement"]];
const DEADLINE_KEYS = ["date", "time", "tz", "quote", "url"] as const;

export function RequirementEditor({ clientId, opportunityId, contentHash, sources, sentences, extras, textTooLong, codes, closeDate, deadline, outcomeNote, today, primary = true }: {
  clientId: number;
  opportunityId: number;
  contentHash: string; // the version this page shows (F-A5)
  sources: SourceItem[];
  sentences: SentenceItem[];
  extras: ExtraItem[];
  textTooLong: boolean; // Minor 6
  codes: string[];
  closeDate: string | null;
  deadline: Deadline;
  outcomeNote: string;
  today: string;
  primary?: boolean; // Save the review is the page's primary action (Task 28c, T26b M-8: not while a saved review waits for the owner's approval)
}) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [resolutions, setResolutions] = useState<Resolution[]>(sentences.map((s) => (s.resolution === "none" ? "none" : "open")));
  const [kinds, setKinds] = useState<(RequirementKind | "")[]>(sentences.map(() => ""));
  // the new requirements from other sources: a key per row (never reused), each row's kind
  const [added, setAdded] = useState<{ key: number; kind: RequirementKind | "" }[]>([]);
  const [deadlineDate, setDeadlineDate] = useState(deadline.date);
  const [status, setStatus] = useState("");
  const cite = sources.flatMap((s, i) => (s.link ? [{ index: i, name: s.name }] : []));
  const mismatch = deadlineMismatch(deadlineDate, closeDate);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const get = (name: string) => String(form.get(name) ?? "");
    const fieldsOf = (row: string) => {
      const prefix = `${row}-f-`;
      const out: Record<string, string> = {};
      for (const [key, value] of form.entries()) if (key.startsWith(prefix) && key !== `${prefix}codes`) out[key.slice(prefix.length)] = String(value);
      out.codes = form.getAll(`${prefix}codes`).map(String).join(",");
      return out;
    };
    // what a rule row says, by its field names' prefix (s<n> for a sentence, x<key> for another source's requirement)
    const ruleOf = (row: string, kind: RequirementKind | "") => ({
      ...(kind ? { kind } : {}),
      severity: get(`${row}-severity`) === "adjustable" ? "adjustable" as const : "hard" as const,
      fields: fieldsOf(row),
      source: Number(get(`${row}-source`) || cite[0]?.index || 0),
      section: get(`${row}-section`),
    });
    setStatus("");
    const saved = await submit(() =>
      saveRequirementReview({
        client_id: clientId,
        opportunity_id: opportunityId,
        content_hash: contentHash,
        sources: sources.map((s, i) => ({
          index: i, url: s.url, state: (get(`src-${i}-state`) || "unread") as "unread", retrieved_on: get(`src-${i}-retrieved_on`), reason: get(`src-${i}-reason`),
        })),
        sentences: sentences.flatMap((s, i) => s.resolution === "existing" ? [] : [{ index: i, quote: s.quote, resolution: resolutions[i]!, ...ruleOf(`s${i}`, kinds[i] ?? "") }]),
        extra: added.map((x) => ({ quote: get(`x${x.key}-quote`), ...ruleOf(`x${x.key}`, x.kind) })),
        outcome_note: get("review-note"),
        deadline: Object.fromEntries(DEADLINE_KEYS.map((k) => [k, get(`dl-${k}`)])) as Deadline,
      }),
    );
    if (!saved) return;
    setAdded([]); // the new rules now show as the grant's own
    // Task 26b (M-7): a requirement a drafted rule states already was not added again
    const drafted = !saved.drafted ? "" : saved.drafted === 1
      ? " One requirement you added is a rule drafted from the funder research already, so it was not added again."
      : ` ${saved.drafted} requirements you added are rules drafted from the funder research already, so they were not added again.`;
    setStatus(`Saved. An owner or admin approves it on Review once every source is read and every sentence is resolved.${drafted}`);
  }

  const problems = Object.keys(fieldErrors).length;
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex min-w-0 flex-col gap-6">
      <datalist id="count-periods">
        {COUNT_PERIODS.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      <Section id="sources" title="Sources to read">
        <p className="text-sm text-muted-foreground">Read each one in full. The review is complete only when every source is read; one you could not get keeps every check at Needs verification.</p>
        <ReviewSources sources={sources} today={today} errors={fieldErrors} />
      </Section>

      <Section id="sentences" title="Eligibility text, sentence by sentence">
        {textTooLong ? (
          <p className="text-sm">
            The record&apos;s eligibility text is too long to review here, so this review stays incomplete. Read it in the official documents and add
            each requirement it sets under Requirements in the other sources.
          </p>
        ) : sentences.length === 0 ? (
          <p className="text-sm text-muted-foreground">The record gives no eligibility text. The sources above still have to be read; add each requirement they state below.</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">Each sentence becomes a rule, quoted as the funder wrote it, or is marked as setting no requirement. Rules wait for an owner&apos;s or admin&apos;s decision.</p>
            <ol className="flex flex-col">
              {sentences.map((s, i) => (
                <li key={i} className="border-b py-4 first:pt-0 last:border-b-0 last:pb-0">
                  <fieldset className="flex min-w-0 flex-col gap-3">
                    <legend className="flex min-w-0 flex-col gap-1">
                      <span className="meta">Sentence {i + 1}:</span>{" "}
                      <span className="max-w-[75ch] font-medium [overflow-wrap:anywhere]">&ldquo;{s.quote}&rdquo;</span>
                    </legend>
                    {s.rejected.map((r) => (
                      <p key={r.id} className="rounded-md bg-destructive-soft px-3 py-2 text-sm text-destructive [overflow-wrap:anywhere]">
                        A rule for this sentence was rejected ({r.summary}){r.note ? `: ${r.note}` : "."}
                      </p>
                    ))}
                    {s.resolution === "existing" ? (
                      <ul className="flex flex-col gap-1 text-sm">
                        {s.rules.map((r) => (
                          <li key={r.id}>
                            <span className="font-medium">{r.summary}</span> <span className="text-muted-foreground">· {r.state}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <>
                        <div className="flex flex-wrap gap-x-5 gap-y-1">
                          {RESOLUTIONS.map(([value, words]) => (
                            <label key={value} className="flex min-h-8 items-center gap-2 text-sm">
                              <input type="radio" name={`s${i}-resolution`} value={value} checked={resolutions[i] === value}
                                onChange={() => setResolutions((all) => all.map((v, j) => (j === i ? value : v)))} className="size-4 shrink-0" />
                              {words}
                            </label>
                          ))}
                        </div>
                        {resolutions[i] === "rule" && (
                          <RuleEditor row={`s${i}`} errorAt={`sentences.${i}`} kind={kinds[i] ?? ""} onKind={(k) => setKinds((all) => all.map((v, j) => (j === i ? k : v)))}
                            codes={codes} cite={cite} errors={fieldErrors} />
                        )}
                      </>
                    )}
                  </fieldset>
                </li>
              ))}
            </ol>
          </>
        )}
      </Section>

      <Section id="other-sources" title="Requirements in the other sources">
        <p className="text-sm text-muted-foreground">
          The funding announcement, an attachment or the linked page may set a requirement the eligibility text does not. Quote each one as the
          source states it and say where; it becomes a rule that waits for an owner&apos;s or admin&apos;s decision.
        </p>
        {extras.length > 0 && (
          <ul className="flex flex-col" aria-label="Requirements added from the other sources">
            {extras.map((x) => (
              <li key={x.id} className="flex min-w-0 flex-col gap-1 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
                <p className="text-sm"><span className="font-medium">{x.summary}</span> <span className="text-muted-foreground">· {x.state}</span></p>
                <p className="max-w-[75ch] text-sm [overflow-wrap:anywhere]">&ldquo;{x.quote}&rdquo;{x.section ? <span className="text-muted-foreground"> ({x.section})</span> : null}</p>
                {x.rejected && (
                  <p className="rounded-md bg-destructive-soft px-3 py-2 text-sm text-destructive [overflow-wrap:anywhere]">Rejected{x.rejectedNote ? `: ${x.rejectedNote}` : "."}</p>
                )}
              </li>
            ))}
          </ul>
        )}
        {added.map((x, n) => (
          <fieldset key={x.key} className="flex min-w-0 flex-col gap-3 border-t pt-4">
            <legend className="text-sm font-medium">New requirement {n + 1}</legend>
            <TextAreaField label="The requirement, quoted as the source states it" id={`x${x.key}-quote`} maxLength={5000} error={fieldErrors[`extra.${n}.quote`]} />
            <RuleEditor row={`x${x.key}`} errorAt={`extra.${n}`} kind={x.kind} onKind={(k) => setAdded((all) => all.map((v) => (v.key === x.key ? { ...v, kind: k } : v)))}
              codes={codes} cite={cite} errors={fieldErrors} />
            <div>
              <Button type="button" size="sm" variant="outline" onClick={() => setAdded((all) => all.filter((v) => v.key !== x.key))}>Remove this requirement</Button>
            </div>
          </fieldset>
        ))}
        <div>
          <Button type="button" variant="outline" onClick={() => setAdded((all) => [...all, { key: Math.max(0, ...all.map((v) => v.key + 1)), kind: "" }])}>
            Add a requirement from a source
          </Button>
        </div>
      </Section>

      <Section id="deadline" title="Funder's stated deadline">
        <p className="text-sm text-muted-foreground">
          Only when the official documents state the deadline&apos;s time: it is kept with its zone and quote, and it decides the grant&apos;s status for
          your agency. Leave every field blank otherwise.
        </p>
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField label="Date" id="dl-date" type="date" defaultValue={deadline.date} error={fieldErrors["deadline.date"]} onChange={(event) => setDeadlineDate(event.target.value)} />
          <TextField label="Time" id="dl-time" type="time" defaultValue={deadline.time} error={fieldErrors["deadline.time"]} />
          <SelectField label="Time zone" id="dl-tz" defaultValue={deadline.tz} error={fieldErrors["deadline.tz"]}>
            <option value="">Choose the time zone</option>
            {DEADLINE_ZONES.map(([tz, words]) => (
              <option key={tz} value={tz}>
                {words}
              </option>
            ))}
          </SelectField>
        </div>
        <TextField label="The funder's words" id="dl-quote" defaultValue={deadline.quote} maxLength={1000} autoComplete="off" error={fieldErrors["deadline.quote"]}
          hint="Quoted from the document, such as: Applications must be received by 11:59 PM Eastern Time on March 3, 2027." />
        <TextField label="Page that says it (https)" id="dl-url" type="url" defaultValue={deadline.url} autoComplete="off" error={fieldErrors["deadline.url"]} />
        {mismatch && <p role="status" className="text-sm font-medium text-warning">{mismatch}</p>}
      </Section>

      <Section id="note" title="Note">
        <TextAreaField label="Note on the review (optional)" id="review-note" defaultValue={outcomeNote} maxLength={2000} error={fieldErrors.outcome_note}
          hint="Anything the approver should know, such as why a source could not be got." />
      </Section>

      <FocusedError id="review-error" message={problems > 0 ? `${error ?? "Check the highlighted fields."} ${problems === 1 ? "One field needs" : `${problems} fields need`} a change.` : error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant={primary ? "default" : "outline"} focusableWhenDisabled disabled={busy}>
          {busy ? "Saving…" : "Save the review"}
        </Button>
        <p role="status" className="text-sm empty:sr-only">{status}</p>
      </div>
    </form>
  );
}

// One rule: what it requires, that kind's fields (named <row>-f-<field>, as rulesFromFields reads them), how strict it is and where it
// says so; `row` is s<n> for a sentence, x<key> for a requirement from another source, and `errorAt` where the action puts its errors. The
// form states what each choice means for the check: the record's listed codes stay under code 25 (T19-b), a size rule under only 22 or 23
// defines "small" (T19-c), the SBA counts affiliates always and a program's rule says whether they count (F-A7), cost sharing and a share
// are two rules (T19-d), an award range never decides (T19-a), and a hard Other rule stays at Needs verification until judged (T22-b).
function RuleEditor({ row, errorAt, kind, onKind, codes, cite, errors }: {
  row: string; errorAt: string; kind: RequirementKind | ""; onKind: (kind: RequirementKind | "") => void; codes: string[];
  cite: { index: number; name: string }[]; errors: Record<string, string>;
}) {
  const [standard, setStandard] = useState("program");
  const at = (field: string) => `${row}-f-${field}`;
  const err = (field: string) => errors[`${errorAt}.${field}`];
  const field = (label: string, name: string, more: Partial<Parameters<typeof TextField>[0]> = {}) => (
    <TextField label={label} id={at(name)} autoComplete="off" error={err(name)} {...more} />
  );
  const listed = listedCodes(codes);
  const note = (text: string) => <p className="text-sm text-muted-foreground">{text}</p>;
  const params: Partial<Record<RequirementKind, ReactNode>> = {
    applicant_type: (
      <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={err("codes") ? `${at("codes")}-error` : undefined}>
        <legend className="mb-1 text-sm font-medium">Types of applicant it admits</legend>
        {listed.length > 0 && note(`This grant's record lists codes ${listed.join(", ")} and sends the rest to its eligibility text. Each applicant rule must hold on its own, so the listed types stay ticked: add the types this sentence names.`)}
        <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          {Object.entries(APPLICANT_CODES).filter(([c]) => c !== "25" && c !== "99").map(([c, words]) => (
            <label key={c} className="flex min-h-8 items-start gap-2 text-sm">
              <input type="checkbox" name={at("codes")} value={c} defaultChecked={listed.includes(c)} className="mt-0.5 size-4 shrink-0" />
              {words} ({c})
            </label>
          ))}
        </div>
        <FormError id={`${at("codes")}-error`} message={err("codes") ?? null} />
      </fieldset>
    ),
    for_profit: (
      <SelectField label="The applicant must be" id={at("for_profit")} defaultValue="" error={err("for_profit")}>
        <option value="" disabled>Choose</option>
        <option value="yes">A for-profit</option>
        <option value="no">Not a for-profit</option>
      </SelectField>
    ),
    small_business_size: (
      <>
        {sizeNote(codes) && note(sizeNote(codes)!)}
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label="Size standard" id={at("standard")} value={standard} onChange={(event) => setStandard(event.target.value)} error={err("standard")}>
            <option value="program">The program&apos;s own limits</option>
            <option value="sba_naics">The SBA standard for the customer&apos;s NAICS code</option>
          </SelectField>
          <SelectField label="Counted on" id={at("basis")} defaultValue="employees" error={err("basis")}>
            <option value="employees">Employees</option>
            <option value="receipts">Average annual receipts</option>
            <option value="either">Employees or receipts (either limit met)</option>
            <option value="both">Employees and receipts (both limits met)</option>
          </SelectField>
          {field("Most employees (the program's limit)", "max_employees", { inputMode: "numeric" })}
          {field("Most average annual receipts (USD, the program's limit)", "max_receipts", { inputMode: "decimal" })}
          {field("Counting period for employees", "employee_period", { list: "count-periods", maxLength: 200, hint: "In the funder's words; the same choices as the customer's head count. Blank if it states none." })}
          {field("Years receipts are averaged over", "receipts_years", { inputMode: "numeric", hint: "Blank if it states none." })}
        </div>
        {standard === "sba_naics" ? (
          note("The SBA counts affiliates toward every size standard (13 CFR 121.103), so they always count here. The limit comes from the customer's cited size standard fact; the rule needs the period it counts over.")
        ) : (
          <fieldset className="flex min-w-0 flex-col gap-1" aria-describedby={err("include_affiliates") ? `${at("include_affiliates")}-error` : undefined}>
            <legend className="mb-1 text-sm font-medium">Do affiliates count toward the size? (required)</legend>
            {[["yes", "Yes, the program counts affiliates"], ["no", "No, the program counts the applicant alone"]].map(([value, words]) => (
              <label key={value} className="flex min-h-8 items-center gap-2 text-sm">
                <input type="radio" name={at("include_affiliates")} value={value} className="size-4 shrink-0" />
                {words}
              </label>
            ))}
            <FormError id={`${at("include_affiliates")}-error`} message={err("include_affiliates") ?? null} />
          </fieldset>
        )}
      </>
    ),
    location: (
      <div className="grid gap-4 sm:grid-cols-2">
        {field("State codes", "states", { hint: "Such as TX, OK." })}
        <SelectField label="Where" id={at("basis")} defaultValue="state" error={err("basis")}>
          <option value="state">Located in</option>
          <option value="service_area">Serves</option>
        </SelectField>
      </div>
    ),
    naics: field("NAICS codes it starts with", "prefixes", { hint: "2 to 6 digits each, such as 3118." }),
    max_employees: field("Most employees", "max", { inputMode: "numeric" }),
    min_years: field("Least years in business", "years", { inputMode: "numeric" }),
    min_revenue: field("Least annual revenue (USD)", "amount", { inputMode: "decimal" }),
    max_revenue: field("Most annual revenue (USD)", "amount", { inputMode: "decimal" }),
    certification: (
      <SelectField label="Certification" id={at("name")} defaultValue="" error={err("name")}>
        <option value="" disabled>Choose</option>
        {Object.entries(FLAG_PARTS.certifications).map(([k, words]) => <option key={k} value={k}>{words}</option>)}
      </SelectField>
    ),
    registration: (
      <SelectField label="Registration" id={at("name")} defaultValue="" error={err("name")}>
        <option value="" disabled>Choose</option>
        {Object.entries(FLAG_PARTS.registrations).map(([k, words]) => <option key={k} value={k}>{words}</option>)}
      </SelectField>
    ),
    cost_share: (
      <>
        {field("Required share (percent, optional)", "share_pct", { inputMode: "decimal" })}
        {note("Cost sharing is saved as its own rule, which must be met. A share stated here is saved as a second rule at the strictness chosen below; both quote this sentence.")}
      </>
    ),
    request_range: (
      <>
        <div className="grid gap-4 sm:grid-cols-2">
          {field("Smallest award (USD)", "floor", { inputMode: "decimal" })}
          {field("Largest award (USD)", "ceiling", { inputMode: "decimal" })}
        </div>
        {note("An award range is shown beside the decision and never decides eligibility, so it is saved as adjustable.")}
      </>
    ),
    other: note("Until a staff judgement can be recorded for each customer, a hard Other rule keeps every check at Needs verification."),
  };

  return (
    <div className="flex min-w-0 flex-col gap-4 border-t pt-4">
      <SelectField label="What it requires" id={`${row}-kind`} value={kind} onChange={(event) => onKind(event.target.value as RequirementKind | "")} error={err("kind")}>
        <option value="">Choose what it requires</option>
        {RULE_KINDS.map((k) => (
          <option key={k} value={k}>
            {KIND_WORDS[k]}
          </option>
        ))}
      </SelectField>
      {kind && params[kind]}
      <div className="grid gap-4 sm:grid-cols-3">
        {kind !== "request_range" && (
          <SelectField label="How strict" id={`${row}-severity`} defaultValue="hard" error={err("severity")}>
            <option value="hard">Must be met</option>
            <option value="adjustable">Can be adjusted: shown, never decides</option>
          </SelectField>
        )}
        <SelectField label="Where it says so" id={`${row}-source`} defaultValue={String(cite[0]?.index ?? 0)} error={err("source")}>
          {cite.map((c) => (
            <option key={c.index} value={c.index}>
              {c.name}
            </option>
          ))}
        </SelectField>
        <TextField label="Section or page" id={`${row}-section`} autoComplete="off" maxLength={300} error={err("section")} placeholder="Section C.1, page 12" />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- an owner's or admin's decisions

// testData: the grant is a test record, said beside its name where the list shows it (F4; the requirement review page has the banner).
// drafted: a rule drafted from the funder research (Task 26b), with its statement's document and page; note: its note, such as "The funder
// research changed. Check this rule again."
export type RuleItem = {
  id: number; grantTitle: string; grantHref: string; quote: string; summary: string; strict: string; cite: { href: string | null; section: string | null }; again: boolean;
  testData?: boolean; drafted?: DraftedFrom | null; note?: string | null;
};
export type DraftedFrom = { title: string | null; page: number | null };

const DRAFTED_TIP = "Approving the funder research turned this statement of the funder's documents into a rule. An owner or admin approves or rejects it, as with a rule your staff write.";
// the drafted rule's label, with its meaning on hover and focus; sized to its words in a column
const DraftedTag = () => (
  <div className="w-fit">
    <TermTip term="Drafted from funder research" tip={DRAFTED_TIP} tone="neutral" />
  </div>
);
// where a drafted rule's statement is: its document and page
const draftedWhere = (d: DraftedFrom) => `${d.title ?? "The funder's document"}${d.page ? `, page ${d.page}` : ""}`;

// Every rule drafted from the funder research on the grant, decided or not, as the requirement review lists it for anyone preparing it (Task
// 26b): its rule, state, quote, document and page with its link, and its note (a rejection's, or "The funder research changed").
export type DraftedItem = { id: number; summary: string; state: string; quote: string; href: string | null; drafted: DraftedFrom; note: string | null; rejected: boolean };
export function DraftedRules({ items }: { items: DraftedItem[] }) {
  return (
    <ul className="flex flex-col" aria-label="Rules drafted from the funder research">
      {items.map((x) => (
        <li key={x.id} className="flex min-w-0 flex-col gap-1 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
          <DraftedTag />
          <p className="text-sm"><span className="font-medium">{x.summary}</span> <span className="text-muted-foreground">· {x.state}</span></p>
          <p className="max-w-[75ch] text-sm [overflow-wrap:anywhere]">&ldquo;{x.quote}&rdquo;</p>
          <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
            {x.href ? (
              <a href={x.href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                {draftedWhere(x.drafted)}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : draftedWhere(x.drafted)}
          </p>
          {x.note && (x.rejected
            ? <p className="rounded-md bg-destructive-soft px-3 py-2 text-sm text-destructive [overflow-wrap:anywhere]">Rejected: {x.note}</p>
            : <p className="max-w-[75ch] text-sm font-medium [overflow-wrap:anywhere]">{x.note}</p>)}
        </li>
      ))}
    </ul>
  );
}

// The staff and drafted rules waiting for a decision (ruling T13-l), each approved or rejected on its own; a rejection needs its note, which a
// staff rule's author reads on the requirement review (T22-a). The notice of the last decision stays above the list. Task 28c (task-26b-review.md
// M-3, M-8): a drafted rule with no secure citation says so, not a bare section; Approve and Reject are equal choices, neither the page's
// primary action, except with `primary`: then the first rule's Approve is the page's one (fix round 1, ruling T28c-a: rules waiting beside
// a saved review, so deciding them is the next step).
export function RuleQueue({ clientId, items, showGrant = true, primary = false }: { clientId: number; items: RuleItem[]; showGrant?: boolean; primary?: boolean }) {
  const [done, setDone] = useState("");
  return (
    <>
      <p role="status" className="text-sm font-medium empty:hidden">{done}</p>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No rule waits for a decision.</p>
      ) : (
        <ul className="flex flex-col">
          {items.map((r, index) => (
            <li key={r.id} className="flex min-w-0 flex-col gap-2 border-b py-4 first:pt-0 last:border-b-0 last:pb-0">
              {showGrant && <AppLink href={r.grantHref} className="w-fit text-sm [overflow-wrap:anywhere]">{r.grantTitle}</AppLink>}
              {showGrant && r.testData && <TestDataTag />}
              {r.drafted && <DraftedTag />}
              <p className="font-medium [overflow-wrap:anywhere]">{r.summary}</p>
              <p className="max-w-[75ch] text-sm [overflow-wrap:anywhere]">&ldquo;{r.quote}&rdquo;</p>
              <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                {r.strict} · {r.cite.href ? (
                  <a href={r.cite.href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                    {r.drafted ? draftedWhere(r.drafted) : r.cite.section || "the source"}
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                ) : r.drafted ? "Citation not available" : (r.cite.section || "no citation")}
                {r.again && " · approved for an earlier version of the grant: decide it again"}
              </p>
              {r.note && <p className="max-w-[75ch] text-sm font-medium [overflow-wrap:anywhere]">{r.note}</p>}
              <RuleDecision clientId={clientId} rule={r} onDone={setDone} primary={primary && index === 0} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// Fix round 1 (ruling T28c-a, 26b M-2): a note is a rejection's, so Approve offers none and no typed note is dropped by an approval; the note
// field and its Reject the rule button are in the Reject disclosure.
function RuleDecision({ clientId, rule, onDone, primary }: { clientId: number; rule: RuleItem; onDone: (notice: string) => void; primary: boolean }) {
  const uid = useId();
  const approval = useSubmit();
  const { formRef, busy: rejecting, error: rejectError, fieldErrors, submit: submitRejection } = useSubmit(); // destructured: react-hooks/refs refuses reading a ref off the object in render
  const busy = approval.busy || rejecting;
  async function approve() {
    if (busy) return;
    if ((await approval.submit(() => decideRule({ client_id: clientId, rule_id: rule.id, approve: true, note: "" }))) === null) return;
    onDone(`Approved the rule: ${rule.summary}.`);
  }
  async function reject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const note = String(new FormData(event.currentTarget).get(`${uid}note`) ?? "");
    if ((await submitRejection(() => decideRule({ client_id: clientId, rule_id: rule.id, approve: false, note }))) === null) return;
    // no person wrote a drafted rule, so nobody is told of its rejection: the note stays with the rule
    onDone(`Rejected the rule: ${rule.summary}.${rule.drafted ? "" : " Its author reads your note."}`);
  }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <FocusedError id={`${uid}error`} message={approval.error} />
      <div>
        <Button type="button" size="sm" variant={primary ? "default" : "outline"} focusableWhenDisabled disabled={busy} onClick={() => void approve()}>
          Approve
        </Button>
      </div>
      <Collapsible title="Reject" label={`Reject: ${rule.summary}`} flat>
        <form ref={formRef} aria-label={`Reject: ${rule.summary}`} onSubmit={(event) => void reject(event)} onKeyDown={stopEnterSubmit} noValidate
          className="flex min-w-0 flex-col gap-2">
          <TextAreaField label="Why it is rejected (required)" id={`${uid}note`} maxLength={2000} error={fieldErrors.note}
            hint={`${rule.drafted ? "Kept with the rule" : "Its author reads it"}, such as: the page says Oklahoma, not Texas.`} />
          <FocusedError id={`${uid}reject-error`} message={Object.keys(fieldErrors).length > 0 ? null : rejectError} />
          <Button type="submit" size="sm" variant="outline" className="w-fit" focusableWhenDisabled disabled={busy}>
            {rejecting ? "Rejecting…" : "Reject the rule"}
          </Button>
        </form>
      </Collapsible>
    </div>
  );
}

export type ReviewItem = {
  id: number; grantTitle: string; grantHref: string; reviewHref: string; read: number; total: number; missing: number; resolved: boolean; complete: boolean;
  note: string | null; saved: string; testData?: boolean;
};

// The requirement reviews waiting for approval. Approve is offered on each; the database refuses one with missing documents (GR007), a
// waiting staff rule (GR012) or a grant that changed since it was saved (GR013), and the refusal is said on the review in those words.
// `primary`: Approve the review is the page's primary action (Task 28c, T26b M-8: on the review's own page; never in the Review page's list).
export function ReviewQueue({ clientId, items, showGrant = true, primary = false }: { clientId: number; items: ReviewItem[]; showGrant?: boolean; primary?: boolean }) {
  const [done, setDone] = useState("");
  return (
    <>
      <p role="status" className="text-sm font-medium empty:hidden">{done}</p>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No requirement review waits for approval.</p>
      ) : (
        <ul className="flex flex-col">
          {items.map((r) => (
            <li key={r.id} className="flex min-w-0 flex-col gap-1.5 border-b py-4 first:pt-0 last:border-b-0 last:pb-0">
              {showGrant && <AppLink href={r.grantHref} className="w-fit font-medium [overflow-wrap:anywhere]">{r.grantTitle}</AppLink>}
              {showGrant && r.testData && <TestDataTag />}
              <p className="text-sm">
                <span className="font-medium">{r.complete ? "Complete" : "Incomplete"}</span>: {r.read} of {r.total} sources read
                {r.missing > 0 ? `, ${r.missing} could not be got` : ""}; {r.resolved ? "every sentence resolved" : "sentences still to resolve"}.
              </p>
              <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                Saved {r.saved}{r.note ? ` · ${r.note}` : ""} · <AppLink href={r.reviewHref}>Open the review</AppLink>
              </p>
              <ApproveReview clientId={clientId} review={r} onDone={setDone} primary={primary} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ApproveReview({ clientId, review, onDone, primary }: { clientId: number; review: ReviewItem; onDone: (notice: string) => void; primary: boolean }) {
  const uid = useId();
  const { busy, error, submit } = useSubmit();
  async function approve() {
    if (busy) return;
    if ((await submit(() => approveRequirementReview({ client_id: clientId, review_id: review.id }))) === null) return;
    onDone(`Approved the review of ${review.grantTitle}. Every open application on it is checked again.`);
  }
  return (
    <div className="flex min-w-0 flex-col gap-2 pt-1">
      <FocusedError id={`${uid}error`} message={error} />
      <div>
        <Button type="button" size="sm" variant={primary ? "default" : "outline"} focusableWhenDisabled disabled={busy} onClick={() => void approve()}>
          {busy ? "Approving…" : "Approve the review"}
        </Button>
      </div>
    </div>
  );
}
