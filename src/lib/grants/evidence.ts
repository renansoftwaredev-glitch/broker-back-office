// Grant intelligence Task 10 (spec §4.2, §9.3, §10; ruling T10-b): the evidence library's rows. Each fact in words, from its own row: its
// value or claim, where it came from (the document, page and quote of a document fact), its state, who confirmed or rejected it, when and
// with what note, and what may be done to it. Grouped by state, the current facts first; replaced (superseded) and rejected facts go to
// the history and are never dropped. Pure: the page passes the team's emails and the client's time zone.
import { dayIn } from "@/lib/format";
import type { FactRecord } from "./data";
import { FACT_CATALOGUE, type FactKey, type FactRow } from "./facts";
import { buildProfile, type ProfileEntry } from "./profile";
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
  checks: string[]; // "Confirmed by … on …: note", then "Rejected by … on …: note" (a fact can have both, T10-h)
  form: Record<string, string> | null; // the edit form's starting text (formValues), for a valid value
  actions: FactAction[];
  documentId: number | null; // the vault document it cites (an edit keeps it): the ?document= filter (Task 11)
  origin: FactRecord["source"]; // the ?source= filter
};

const STEP_WORDS = new Map(wizardSteps().map((s) => [s.key, s.words]));

// A team member by email; someone no longer on the team (or no one) in words, never blank.
const person = (id: string | null, emails: ReadonlyMap<string, string>) => (id && emails.get(id)) || "a former team member";

// today: "YYYY-MM-DD" in the client's time zone; a fact past its valid_until reads as expired before the daily job marks it, as the profile
// reads it (profile.ts).
export function factViews(facts: readonly FactRecord[], { documents, emails, timeZone, archived, today }: {
  documents: ReadonlyMap<number, string>;
  emails: ReadonlyMap<string, string>;
  timeZone: string;
  archived: boolean;
  today: string;
}): FactView[] {
  const replaced = new Set(facts.flatMap((f) => (f.supersedes_id === null ? [] : [f.supersedes_id])));
  return facts.map((f) => {
    const key = f.field_key !== null && Object.hasOwn(FACT_CATALOGUE, f.field_key) ? f.field_key : null;
    const lapsed = (f.state === "unconfirmed" || f.state === "confirmed") && f.valid_until !== null && f.valid_until < today;
    const state: FactState = replaced.has(f.id) ? "superseded" : lapsed ? "expired" : f.state;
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
    const line = (words: string, by: string | null, at: string, note: string | null) =>
      `${words} by ${person(by, emails)} on ${dayIn(at, timeZone)}${note ? `: ${note}` : ""}`;
    const checks = [
      ...(f.confirmed_at ? [line("Confirmed", f.confirmed_by, f.confirmed_at, f.confirm_note)] : []),
      ...(f.state === "rejected" && f.rejected_at ? [line("Rejected", f.rejected_by, f.rejected_at, f.reject_note)] : []),
    ];
    // a value its key refuses is never confirmed as it is: edit it or reject it (T10-h)
    const actions: FactAction[] = archived ? []
      : state === "unconfirmed" ? (key !== null && !valid ? ["edit", "reject"] : ["confirm", "edit", "reject"])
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
      checks,
      form: key && valid ? formValues(key, f.value) : key ? {} : null,
      actions,
      documentId: f.document_id,
      origin: f.source,
    };
  });
}

const ORDER = Object.keys(FACT_CATALOGUE) as FactKey[];
const rank = (v: FactView) => (v.key === null ? ORDER.length : ORDER.indexOf(v.key));

// The library's parts: to confirm, confirmed, expired (current facts, by the catalogue's order, then the newest), then the history (replaced
// and rejected, newest first). An expired fact whose question has a current fact again goes to the history, with nothing to do (T10-h).
export function evidenceGroups(views: readonly FactView[]) {
  const answered = new Set(views.filter((v) => v.key !== null && (v.state === "unconfirmed" || v.state === "confirmed")).map((v) => v.key));
  const outdated = (v: FactView) => v.state === "expired" && answered.has(v.key);
  const current = (state: FactState) => views.filter((v) => v.state === state && !outdated(v)).sort((a, b) => rank(a) - rank(b) || b.id - a.id);
  return {
    toConfirm: current("unconfirmed"),
    confirmed: current("confirmed"),
    expired: current("expired"),
    history: views
      .filter((v) => v.state === "superseded" || v.state === "rejected" || outdated(v))
      .map((v) => (outdated(v) ? { ...v, actions: [] } : v))
      .sort((a, b) => b.id - a.id),
  };
}

export const FACT_SOURCES = ["document", "staff_entry", "client_statement"] as const satisfies readonly FactRecord["source"][];
export type EvidenceFilter = { document: number | null; source: FactRecord["source"] | null };

// Task 11 (spec §9.3, §10; ruling T11-g): the library's filters from the page's address: ?document=<vault document id> (a document row's
// "N facts found" link) and ?source=<source>. Anything else, or a value given twice, is no filter.
export function evidenceFilter(search: Record<string, string | string[] | undefined>): EvidenceFilter {
  const document = typeof search.document === "string" && /^[1-9][0-9]{0,15}$/.test(search.document) ? Number(search.document) : null;
  const source = FACT_SOURCES.find((s) => s === search.source) ?? null;
  return { document, source };
}

// The parts with only the facts the filter keeps. The parts are worked out from every fact first (evidenceGroups), so an edit's old row
// stays Replaced, and an expired one stays in the history, whatever the filter shows.
export function filterGroups(groups: ReturnType<typeof evidenceGroups>, { document, source }: EvidenceFilter): ReturnType<typeof evidenceGroups> {
  if (document === null && source === null) return groups;
  const keep = (v: FactView) => (document === null || v.documentId === document) && (source === null || v.origin === source);
  return {
    toConfirm: groups.toConfirm.filter(keep),
    confirmed: groups.confirmed.filter(keep),
    expired: groups.expired.filter(keep),
    history: groups.history.filter(keep),
  };
}

// Phase 3 Task 29 (spec §4.7, foundation check D2): the marker grant_dispose_confirm writes into the quote of each fact of a disposed document
export const DISPOSED_QUOTE = "[document disposed]";

/** Whether the document behind a fact was disposed of: it cites a document and carries the marker. Keyed on document_id, as disposal is;
 * private.grant_fact_evidence_gone is its SQL twin (grants_p3_briefs.test.sql holds the case table both answer). */
export const evidenceGone = (fact: { document_id: number | null; quote: string | null }): boolean =>
  fact.document_id !== null && fact.quote === DISPOSED_QUOTE;

/** The only source of facts for a brief's inputs, the assessments and the Phase 4 packet: confirmed facts on or before their last day
 * (today: "YYYY-MM-DD"), split into those with their evidence (usable) and those whose document was disposed of (a claim with no evidence
 * left). Unconfirmed, rejected and expired facts are in neither, nor is one an edit replaced (Task 31: the edit leaves the old row
 * confirmed, so `facts` must hold the whole workspace for its edits to be seen). */
export function usableFacts<T extends Pick<FactRecord, "id" | "state" | "valid_until" | "document_id" | "quote" | "supersedes_id">>(
  facts: readonly T[],
  today: string,
): { usable: T[]; evidenceGone: T[] } {
  const replaced = new Set(facts.map((f) => f.supersedes_id));
  const current = facts.filter((f) => f.state === "confirmed" && (f.valid_until === null || f.valid_until >= today) && !replaced.has(f.id));
  return { usable: current.filter((f) => !evidenceGone(f)), evidenceGone: current.filter(evidenceGone) };
}

/** Ruling T31-a (I-2), one fact rule on every reader (ruling T42b-b): each key's newest confirmed fact (buildProfile), known only while it is
 * usable. A key whose newest confirmed fact lost its document is not known: the older value it displaced never comes back. The match, the
 * brief's comparables, Readiness and the guide's open items all read it. */
export function knownFacts<T extends FactRow & Pick<FactRecord, "document_id" | "quote">>(facts: readonly T[], today: string): Map<FactKey, ProfileEntry> {
  const { usable, evidenceGone: gone } = usableFacts(facts, today);
  const ids = new Set(usable.map((f) => f.id));
  return new Map([...buildProfile([...usable, ...gone], today)].filter(([, entry]) => ids.has(entry.factId)));
}

/** Task 42d fix round 1 (I-4, ruling T42b-b): the facts a verified fact may cite, as private.grant_claim_valid holds a staff one to them: the
 *  usable facts that are their key's newest (knownFacts), and the staff judgements (no key). The brief (briefFacts) and the Strategy page's
 *  "Add a statement" options both read it, so neither offers a value the database refuses. */
export function citableFacts<T extends FactRow & Pick<FactRecord, "document_id" | "quote">>(facts: readonly T[], today: string): T[] {
  const known = new Set([...knownFacts(facts, today).values()].map((e) => e.factId));
  return usableFacts(facts, today).usable.filter((f) => f.field_key === null || known.has(f.id));
}
