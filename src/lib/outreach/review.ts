// Task R6b-4 (lead engine spec rev 8 "The structured editor", "Voice, LinkedIn"; Screen decisions 2 and 4; the mock to-review.html): what
// To review, the structured editor and the LinkedIn note tasks read and check. The queue and the notes are read through the member's own
// session (row-level security). The editor's context (the lead's fact sheet, the phrases it can take, the sender and the footer) needs the
// service role (buildFactSheet): the caller hands in the client's scopedDb, and it is read only after the member's own session opened the
// draft through outreach_draft_revise (membership, aal2, Trifecta's own account) or read the lead (row-level security) on Trifecta's own
// account. This module never holds the service role itself (tests/unit/admin-client-guard.test.ts).
import "server-only";
import { notFound } from "next/navigation";
import type { Supabase } from "@/lib/actions/common";
import { type DraftContext, draftForPerson, outreachContext, type PhraseChoice, phraseChoices, saveFactCheck } from "@/lib/automation/outreach-draft";
import type { Json } from "@/lib/database.types";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { type ChecksResult, runChecks } from "./checks-pipeline";
import type { RuleProblem } from "./rules-check";
import { type CheckState, checkState, inToReview } from "./review-rules";
import { type EmailCheck, senderNames } from "./screens";

const rowsOf = <T>({ data, error }: { data: unknown; error: { code?: string } | null }, what: string): T[] => {
  if (error) throw new Error(`could not ${what} (${error.code ?? "unknown"})`);
  return (data ?? []) as T[];
};
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const one = <T>(embed: T | T[] | null | undefined): T | null => (Array.isArray(embed) ? (embed[0] ?? null) : (embed ?? null));
const texts = (value: Json, key: "message" | "reason"): string[] =>
  (Array.isArray(value) ? value : []).map((p) => (isObject(p) && typeof p[key] === "string" ? (p[key] as string) : typeof p === "string" ? p : "")).filter(Boolean);
const factIdsOf = (structure: Json): string[] => {
  const sentences = isObject(structure) && Array.isArray(structure.sentences) ? structure.sentences : [];
  return [...new Set(sentences.flatMap((s) => (isObject(s) && Array.isArray(s.facts) ? s.facts.filter((f): f is string => typeof f === "string") : [])))];
};

type CheckRow = {
  id: number; lead_id: number; step: number | null; enrollment_id: number | null; revision: number; subject: string | null; body: string | null; rules_result: string;
  rules_problems: Json; fact_result: string | null; fact_reasons: Json; passed: boolean | null; approved_at: string | null; sent_by: string | null; superseded_by: number | null;
  edited_by: string | null; sender_id: string | null; created_at: string; structure: Json;
};
const CHECK_COLUMNS = "id, lead_id, step, enrollment_id, revision, subject, body, rules_result, rules_problems, fact_result, fact_reasons, passed, approved_at, sent_by, superseded_by, edited_by, sender_id, created_at, structure";
type LeadRow = { id: number; run_id: number; state: string; email: string | null; contact_id: number | null; companies: { name: string } | { name: string }[] | null };

const emailOf = (c: CheckRow, sender: string | null): EmailCheck => ({
  id: c.id, subject: c.subject, body: c.body, rules: c.rules_result, problems: texts(c.rules_problems, "message"), fact: c.fact_result, factReasons: texts(c.fact_reasons, "reason"),
  passed: c.passed === true, approvedAt: c.approved_at, sender, at: c.created_at, factIds: factIdsOf(c.structure),
});

// ---------------------------------------------------------------- To review (Screen decision 2)

export type QueueItem = { checkId: number; leadId: number; name: string; to: string | null; first: boolean; edited: boolean; state: CheckState; email: EmailCheck };

/**
 * The drafts To review holds: each draft's newest revision not yet approved, of a lead still Ready (a first email) or of a run still going (a
 * follow-up), that is a follow-up, flagged by a check, or edited by a person; oldest first.
 */
export async function loadReviewQueue(supabase: Supabase, clientId: number): Promise<QueueItem[]> {
  const checks = rowsOf<CheckRow>(
    await supabase.from("outreach_checks").select(CHECK_COLUMNS).eq("client_id", clientId).eq("kind", "draft").is("superseded_by", null).is("approved_at", null).is("sent_by", null)
      .order("created_at").limit(200),
    "read the drafts",
  ).filter((c) => inToReview({ step: c.step, passed: c.passed === true, editedBy: c.edited_by }));
  if (checks.length === 0) return [];
  const runIds = [...new Set(checks.map((c) => c.enrollment_id).filter((id): id is number => id !== null))];
  const [leads, runs, names] = await Promise.all([
    supabase.from("outbound_leads").select("id, run_id, state, email, contact_id, companies!outbound_leads_client_id_company_id_fkey(name)").eq("client_id", clientId)
      .in("id", [...new Set(checks.map((c) => c.lead_id))]),
    runIds.length ? supabase.from("enrollments").select("id, status").eq("client_id", clientId).in("id", runIds) : Promise.resolve({ data: [], error: null }),
    senderNames(supabase, clientId, [...new Set(checks.map((c) => c.sender_id).filter((s): s is string => s !== null))]),
  ]);
  const leadRows = rowsOf<LeadRow>(leads, "read the leads");
  const live = new Set(rowsOf<{ id: number; status: string }>(runs, "read the runs").filter((r) => r.status === "active").map((r) => r.id));
  return checks.flatMap((c) => {
    const lead = leadRows.find((l) => l.id === c.lead_id);
    const waiting = c.enrollment_id !== null ? live.has(c.enrollment_id) : lead?.state === "ready";
    if (!lead || !waiting) return [];
    return [{
      checkId: c.id, leadId: c.lead_id, name: one(lead.companies)?.name ?? "A business", to: lead.email, first: c.step === 1, edited: c.edited_by !== null,
      state: checkState({ rules: c.rules_result, fact: c.fact_result, passed: c.passed === true }), email: emailOf(c, c.sender_id ? (names.get(c.sender_id) ?? null) : null),
    }];
  });
}

// ---------------------------------------------------------------- the structured editor

export type EditorFact = { id: string; n: number; text: string; date: string; source: string };
export type EditorBase = { facts: EditorFact[]; phrases: PhraseChoice[]; subjects: PhraseChoice[]; problems: NoteProblem[]; footer: string | null };
export type DraftEditor = EditorBase & {
  kind: "open"; checkId: number; leadId: number; runId: number | null; name: string; to: string | null; from: string | null; first: boolean; revision: number; edited: boolean;
  structure: Json; fact: string | null; factReasons: string[]; checkedAt: string; passed: boolean;
};
export type DraftView =
  | DraftEditor
  | { kind: "superseded"; newest: number }
  | { kind: "approved"; checkId: number; leadId: number; runId: number | null; name: string; to: string | null; email: EmailCheck; first: boolean };

const SOURCE_WORDS: Record<string, string> = {
  "light audit": "Light site check", "full audit": "Full site check", site: "Their website", audit: "Site check", crm: "The CRM", person: "A person on your team",
  state_record: "State licence record", overture: "Open map data", osm: "Open map data", paid: "Paid contact data", upload: "Upload",
};
/** The lead's facts as the editor binds them: the sheet's, then the company facts, numbered. */
export function editorFacts(context: DraftContext): EditorFact[] {
  return [
    ...context.sheet.facts.map((f) => ({ id: f.id, text: f.text, date: f.date, source: SOURCE_WORDS[f.source] ?? f.source })),
    ...context.sheet.company.map((f) => ({ id: f.id, text: `Company fact: ${f.value}`, date: f.confirmedOn, source: "Trifecta's company facts" })),
  ].map((f, i) => ({ ...f, n: i + 1 }));
}
const base = (context: DraftContext, checked: ChecksResult, phrases: PhraseChoice[], subjects: PhraseChoice[]): EditorBase => ({
  facts: editorFacts(context), phrases, subjects, problems: checked.rules, footer: checked.rendered?.footer ?? null,
});

/** A draft as the editor opens it: its newest words and bindings, the Rules check run again now, its Fact check as stored. */
export async function loadDraftEditor(supabase: Supabase, db: ScopedDb, clientId: number, checkId: number): Promise<DraftView> {
  const { data, error } = await supabase.from("outreach_checks").select(`${CHECK_COLUMNS}, kind`).eq("client_id", clientId).eq("id", checkId).maybeSingle();
  if (error) throw new Error(`could not read the draft (${error.code})`);
  const row = data as (CheckRow & { kind: string }) | null;
  if (!row || row.kind !== "draft") notFound();
  if (row.superseded_by !== null) return { kind: "superseded", newest: row.superseded_by };
  const lead = rowsOf<LeadRow>(
    await supabase.from("outbound_leads").select("id, run_id, state, email, contact_id, companies!outbound_leads_client_id_company_id_fkey(name)").eq("client_id", clientId).eq("id", row.lead_id),
    "read the lead",
  )[0];
  const name = one(lead?.companies)?.name ?? "A business";
  if (row.approved_at !== null || row.sent_by !== null) {
    const names = await senderNames(supabase, clientId, row.sender_id ? [row.sender_id] : []);
    return { kind: "approved", checkId, leadId: row.lead_id, runId: lead?.run_id ?? null, name, to: lead?.email ?? null, first: row.step === 1, email: emailOf(row, row.sender_id ? (names.get(row.sender_id) ?? null) : null) };
  }
  const { context } = await draftForPerson(supabase, db, { clientId, checkId, structure: row.structure });
  const checked = await runChecks({ structure: row.structure, ...context });
  const { phrases, subjects } = phraseChoices(context);
  return {
    kind: "open", ...base(context, checked, phrases, subjects), checkId, leadId: row.lead_id, runId: lead?.run_id ?? null, name, to: lead?.email ?? null, from: context.render.sender?.name ?? null,
    first: row.step === 1, revision: row.revision, edited: row.edited_by !== null, structure: row.structure, fact: row.fact_result, factReasons: texts(row.fact_reasons, "reason"),
    checkedAt: row.created_at, passed: row.passed === true,
  };
}

/** The Rules check of an edit, as the person types (no Fact check, nothing saved): its problems and the footer the send would add. */
export async function checkDraftEdit(supabase: Supabase, db: ScopedDb, clientId: number, checkId: number, structure: unknown): Promise<{ problems: RuleProblem[]; footer: string | null }> {
  const { context } = await draftForPerson(supabase, db, { clientId, checkId, structure });
  const checked = await runChecks({ structure, ...context });
  return { problems: checked.rules, footer: checked.rendered?.footer ?? null };
}

// ---------------------------------------------------------------- LinkedIn note tasks (spec "Voice, LinkedIn")

export const NOTE_MAX = 300; // [A] LinkedIn's connection note
// "If it would help, just reply to this email." says email: not for a LinkedIn note
const NOT_IN_NOTES = new Set(["close_reply"]);
/** A Rules-check problem, or one of a note's own (an email-only phrase, more than 300 characters). */
export type NoteProblem = Omit<RuleProblem, "code"> & { code: RuleProblem["code"] | "NOTE_PHRASE" | "NOTE_LENGTH" };
type NoteSentence = { phrase: string; slots: { name: string; value: string }[] } | { text: string; facts: string[] };

export type NoteRow = {
  id: number; leadId: number; name: string; firstName: string | null; profileUrl: string; note: string; passed: boolean; fact: string | null; problems: string[];
  factReasons: string[]; sentAt: string | null; repliedAt: string | null; reply: string | null;
};
type NoteDb = {
  id: number; lead_id: number; profile_url: string; note: string; passed: boolean; fact_result: string | null; rules_problems: Json; fact_reasons: Json; sent_at: string | null;
  replied_at: string | null; reply_note: string | null; structure: Json;
};
const NOTE_COLUMNS = "id, lead_id, profile_url, note, passed, fact_result, rules_problems, fact_reasons, sent_at, replied_at, reply_note, structure";

/** The account's LinkedIn note tasks still open (no reply logged yet), oldest first, each with its business and contact's first name; or one
 *  lead's note, replied or not (`leadId`). */
export async function loadNotes(supabase: Supabase, clientId: number, leadId?: number): Promise<NoteRow[]> {
  const query = supabase.from("linkedin_notes").select(NOTE_COLUMNS).eq("client_id", clientId);
  const notes = rowsOf<NoteDb>(await (leadId === undefined ? query.is("replied_at", null) : query.eq("lead_id", leadId)).order("created_at").limit(200), "read the LinkedIn notes");
  if (notes.length === 0) return [];
  const leads = rowsOf<LeadRow & { contacts: { first_name: string | null } | { first_name: string | null }[] | null }>(
    await supabase.from("outbound_leads").select("id, run_id, state, email, contact_id, companies!outbound_leads_client_id_company_id_fkey(name), contacts!outbound_leads_client_id_contact_id_fkey(first_name)")
      .eq("client_id", clientId).in("id", notes.map((n) => n.lead_id)),
    "read the leads",
  );
  return notes.map((n) => {
    const lead = leads.find((l) => l.id === n.lead_id);
    return {
      id: n.id, leadId: n.lead_id, name: one(lead?.companies)?.name ?? "A business", firstName: one(lead?.contacts)?.first_name ?? null, profileUrl: n.profile_url, note: n.note,
      passed: n.passed, fact: n.fact_result, problems: texts(n.rules_problems, "message"), factReasons: texts(n.fact_reasons, "reason"), sentAt: n.sent_at, repliedAt: n.replied_at,
      reply: n.reply_note,
    };
  });
}

/** Trifecta's own account, by the member's own session (the screens' rule); anything else is 404, as the layout answers. */
async function ownAccount(supabase: Supabase, clientId: number): Promise<void> {
  const { data, error } = await supabase.rpc("is_trifecta_account", { p_client_id: clientId });
  if (error) throw new Error(`could not check the account (${error.code})`);
  if (data !== true) notFound();
}
/** The lead as the member's session reads it (row-level security), or 404. */
async function leadOf(supabase: Supabase, clientId: number, leadId: number): Promise<{ name: string; email: string | null; contactId: number | null }> {
  const lead = rowsOf<LeadRow>(
    await supabase.from("outbound_leads").select("id, run_id, state, email, contact_id, companies!outbound_leads_client_id_company_id_fkey(name)").eq("client_id", clientId).eq("id", leadId),
    "read the lead",
  )[0];
  if (!lead) notFound();
  return { name: one(lead.companies)?.name ?? "A business", email: lead.email, contactId: lead.contact_id };
}

/**
 * A note's checks: the same Rules check as an email's first draft, with no subject and no footer (a note has neither), the phrases that say
 * "email" left out, and at most 300 characters; then, when `fact` is given and the Rules check passed, the Fact check on the note's sentences.
 */
export async function checkNote(context: DraftContext, sentences: NoteSentence[], fact?: Parameters<typeof runChecks>[0]["fact"]) {
  const subject = { phrase: "subject_site", slots: [{ name: "business_name", value: context.sheet.business.name }] }; // a stand-in the check needs; never shown or kept
  const checked = await runChecks({ structure: { subject, sentences }, ...context });
  const note = checked.rendered?.body ?? "";
  const problems: NoteProblem[] = [
    ...checked.rules.filter((p) => p.at !== "subject" && p.at !== "footer"),
    ...sentences.flatMap((s, i): NoteProblem[] => ("phrase" in s && NOT_IN_NOTES.has(s.phrase) ? [{ code: "NOTE_PHRASE", at: i, message: "This phrase is for email, not a LinkedIn note." }] : [])),
    ...(note.length > NOTE_MAX ? [{ code: "NOTE_LENGTH", at: "draft", message: `A LinkedIn note is at most ${NOTE_MAX} characters; this one is ${note.length}.` } as const] : []),
  ];
  const outcome = problems.length === 0 && checked.rendered && fact ? await fact(context.sheet, { ...checked.rendered, subject: "", subjectFacts: null }) : null;
  return { problems, note, fact: outcome };
}

export type NoteEditor = EditorBase & {
  leadId: number; name: string; firstName: string | null; noContact: boolean; structure: { sentences: NoteSentence[] }; profileUrl: string; note: string | null;
  fact: string | null; factReasons: string[]; passed: boolean; sent: boolean;
};

/** A lead's LinkedIn note as the editor opens it: the saved one, or a start (a greeting, the introduction and the offer to send the findings). */
export async function loadNoteEditor(supabase: Supabase, db: ScopedDb, clientId: number, leadId: number): Promise<NoteEditor> {
  await ownAccount(supabase, clientId);
  const lead = await leadOf(supabase, clientId, leadId);
  const saved = rowsOf<NoteDb>(await supabase.from("linkedin_notes").select(NOTE_COLUMNS).eq("client_id", clientId).eq("lead_id", leadId), "read the note")[0] ?? null;
  const empty = { facts: [], phrases: [], subjects: [], problems: [], footer: null };
  const header = { leadId, name: lead.name, profileUrl: saved?.profile_url ?? "", note: saved?.note ?? null, fact: saved?.fact_result ?? null,
    factReasons: saved ? texts(saved.fact_reasons, "reason") : [], passed: saved?.passed === true, sent: saved?.sent_at != null };
  if (lead.contactId === null) return { ...empty, ...header, firstName: null, noContact: true, structure: { sentences: [] } };
  const context = await outreachContext(db, leadId, 1);
  const phrases = phraseChoices(context).phrases.filter((p) => !NOT_IN_NOTES.has(p.id));
  // the first of `ids` this lead can take (greet_name before greet_team: a person's first name when it is known)
  const pick = (...ids: string[]) => ids.flatMap((id) => phrases.filter((p) => p.id === id)).slice(0, 1).map((p) => ({ phrase: p.id, slots: p.slots }));
  const start = [...pick("greet_name", "greet_team"), ...pick("intro"), ...pick("ask_send")];
  const structure = (isObject(saved?.structure) && Array.isArray(saved.structure.sentences) ? saved.structure : { sentences: start }) as { sentences: NoteSentence[] };
  const checked = await checkNote(context, structure.sentences);
  return { ...header, facts: editorFacts(context), phrases, subjects: [], problems: checked.problems, footer: null, firstName: context.sheet.contactFirstName, noContact: false, structure };
}

/** The member's session reads the lead and the account is Trifecta's own; then the lead's context through the service role. */
export async function noteContext(supabase: Supabase, db: ScopedDb, clientId: number, leadId: number): Promise<DraftContext> {
  await ownAccount(supabase, clientId);
  const lead = await leadOf(supabase, clientId, leadId);
  if (lead.contactId === null) throw Object.assign(new Error("no contact"), { code: "NO_CONTACT" });
  return outreachContext(db, leadId, 1);
}

/** Saves a note with its checks, run here (the Rules check, then the Fact check as a person's save runs it). */
export async function saveNote(supabase: Supabase, db: ScopedDb, clientId: number, input: { leadId: number; profileUrl: string; sentences: NoteSentence[]; userId: string }) {
  const context = await noteContext(supabase, db, clientId, input.leadId);
  const checked = await checkNote(context, input.sentences, await saveFactCheck(supabase, db, clientId));
  if (!checked.note) return { noteId: null, problems: checked.problems };
  const { data, error } = await db.rpc("linkedin_note_save", {
    p_lead_id: input.leadId, p_profile_url: input.profileUrl, p_structure: { sentences: input.sentences } as Json, p_note: checked.note.slice(0, NOTE_MAX),
    p_rules_problems: checked.problems as Json, p_fact_result: (checked.fact?.result ?? null) as string, p_fact_reasons: (checked.fact?.reasons ?? []) as Json, p_saved_by: input.userId,
  });
  if (error || data === null) throw Object.assign(new Error("could not save the note"), { code: error?.code });
  return { noteId: data as number, problems: checked.problems };
}
