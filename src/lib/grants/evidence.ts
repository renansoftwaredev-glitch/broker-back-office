// Grant intelligence Task 10 (spec §4.2, §9.3, §10; ruling T10-b): the evidence library's rows. Each fact in words, from its own row: its
// value or claim, where it came from (the document, page and quote of a document fact), its state, who confirmed or rejected it, when and
// with what note, and what may be done to it. Grouped by state, the current facts first; replaced (superseded) and rejected facts go to
// the history and are never dropped. Pure: the page passes the team's emails and the client's time zone.
import { dayIn } from "@/lib/format";
import type { FactRecord } from "./data";
import { FACT_CATALOGUE, type FactKey } from "./facts";
import { claimFor, formValues, showValue, wizardSteps } from "./wizard";

export type FactState = "unconfirmed" | "confirmed" | "expired" | "rejected" | "superseded";
export type FactAction = "confirm" | "edit" | "reject";

export type FactView = {
  id: number;
  supersedesId: number | null;
  key: FactKey | null;
  title: string; // the question, or "Other fact" for a free claim
  step: string | null; // the onboarding step that asks it
  value: string | null; // the value in words (a catalogue key's fact)
  claim: string | null; // the claim, when it says more than the value
  state: FactState;
  source: string; // where it came from and who entered it, when
  quote: string | null; // the passage of a document fact (text, never markup)
  confidence: string | null; // "Extraction confidence 82%": how sure the reading was, never a truth
  checked: string | null; // "Confirmed by …" or "Rejected by …", when
  note: string | null; // the confirmation's or the rejection's note
  form: Record<string, string> | null; // the edit form's starting text (formValues), for a valid value
  actions: FactAction[];
};

const STEP_WORDS = new Map(wizardSteps().map((s) => [s.key, s.words]));

// A team member by email; someone no longer on the team (or no one) in words, never blank.
const person = (id: string | null, emails: ReadonlyMap<string, string>) => (id && emails.get(id)) || "a former team member";

export function factViews(facts: readonly FactRecord[], { documents, emails, timeZone, archived }: {
  documents: ReadonlyMap<number, string>;
  emails: ReadonlyMap<string, string>;
  timeZone: string;
  archived: boolean;
}): FactView[] {
  const replaced = new Set(facts.flatMap((f) => (f.supersedes_id === null ? [] : [f.supersedes_id])));
  return facts.map((f) => {
    const key = f.field_key !== null && Object.hasOwn(FACT_CATALOGUE, f.field_key) ? f.field_key : null;
    const state: FactState = replaced.has(f.id) ? "superseded" : f.state;
    const valid = key !== null && FACT_CATALOGUE[key].schema.safeParse(f.value).success;
    const value = key ? showValue(key, f.value) : null;
    const document = f.document_id === null ? null : `${documents.get(f.document_id) ?? "a linked document"}${f.location ? `, ${f.location}` : ""}`;
    const who = person(f.created_by, emails);
    const on = dayIn(f.created_at, timeZone);
    const source =
      f.source === "document" ? `Read from ${document}`
      : f.source === "client_statement" ? `Stated by the client, entered by ${who} on ${on}`
      : f.supersedes_id !== null ? `Edited by ${who} on ${on}${document ? `; first read from ${document}` : ""}`
      : `Entered by staff: ${who} on ${on}`;
    const checked =
      f.state === "rejected" && f.rejected_at ? `Rejected by ${person(f.rejected_by, emails)} on ${dayIn(f.rejected_at, timeZone)}`
      : f.confirmed_at ? `Confirmed by ${person(f.confirmed_by, emails)} on ${dayIn(f.confirmed_at, timeZone)}`
      : null;
    const actions: FactAction[] = archived ? []
      : state === "unconfirmed" ? ["confirm", "edit", "reject"]
      : state === "confirmed" ? ["edit", "reject"]
      : state === "expired" ? ["edit"]
      : [];
    return {
      id: f.id,
      supersedesId: f.supersedes_id,
      key,
      title: key ? FACT_CATALOGUE[key].label : "Other fact",
      step: key ? (STEP_WORDS.get(FACT_CATALOGUE[key].step) ?? null) : null,
      value,
      claim: key && valid && f.claim === claimFor(key, f.value) ? null : f.claim,
      state,
      source,
      quote: f.quote,
      confidence: f.extraction_confidence === null ? null : `Extraction confidence ${Math.round(f.extraction_confidence * 100)}%`,
      checked,
      note: f.state === "rejected" ? f.reject_note : f.confirm_note,
      form: key && valid ? formValues(key, f.value) : key ? {} : null,
      actions,
    };
  });
}

const ORDER = Object.keys(FACT_CATALOGUE) as FactKey[];
const rank = (v: FactView) => (v.key === null ? ORDER.length : ORDER.indexOf(v.key));

// The library's parts: to confirm, confirmed, expired (current facts, by the catalogue's order, then the newest), then the history (replaced
// and rejected, newest first).
export function evidenceGroups(views: readonly FactView[]) {
  const current = (state: FactState) => views.filter((v) => v.state === state).sort((a, b) => rank(a) - rank(b) || b.id - a.id);
  return {
    toConfirm: current("unconfirmed"),
    confirmed: current("confirmed"),
    expired: current("expired"),
    history: views.filter((v) => v.state === "superseded" || v.state === "rejected").sort((a, b) => b.id - a.id),
  };
}
