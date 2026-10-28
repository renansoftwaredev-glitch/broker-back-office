// Task R6b-4 (lead engine spec rev 8 "The structured editor", "Voice, LinkedIn"; Screen decisions 2 and 4; the mock to-review.html): what
// To review, the structured editor and the LinkedIn note tasks read and check. The queue and the notes are read through the member's own
// session (row-level security). The editor's context (the lead's fact sheet, the phrases it can take, the sender and the footer) needs the
// service role (buildFactSheet): the caller hands in the client's scopedDb, and it is read only after the member's own session opened the
// draft through outreach_draft_revise (membership, aal2, Trifecta's own account) or read the lead (row-level security) on Trifecta's own
// account. This module never holds the service role itself (tests/unit/admin-client-guard.test.ts).
// Fix round 1 (Ruling EN467): the queue is filtered in SQL before its limit (B1, outreach_review_queue); an email that quotes a stale
// finding says so (B4); a follow-up says its step (B16); a lead no longer waiting opens read-only (B11); a phrase row says what backs it and
// a claim phrase this lead cannot take says why (B16); a note over 300 characters is refused, never cut (B3).
import "server-only";
import { notFound } from "next/navigation";
import type { Supabase } from "@/lib/actions/common";
import { type DraftContext, draftForPerson, outreachContext, type PhraseChoice, phraseChoices, saveFactCheck } from "@/lib/automation/outreach-draft";
import type { Json } from "@/lib/database.types";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { type ChecksResult, runChecks } from "./checks-pipeline";
import { FACT_UNAVAILABLE } from "./fact-check";
import { PHRASES, type PhraseId, phraseAvailable, slotsOf } from "./phrases";
import type { RuleProblem } from "./rules-check";
import { type CheckState, checkState, QUEUE_MAX } from "./review-rules";
import { type EmailCheck, senderNames, staleChecks } from "./screens";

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
  id: number; lead_id: number; step: number | null; enrollment_id: number | null; node_id: string | null; revision: number; subject: string | null; body: string | null;
  rules_result: string; rules_problems: Json; fact_result: string | null; fact_reasons: Json; passed: boolean | null; approved_at: string | null; sent_by: string | null;
  superseded_by: number | null; edited_by: string | null; sender_id: string | null; created_at: string; structure: Json;
};
const CHECK_COLUMNS = "id, lead_id, step, enrollment_id, node_id, revision, subject, body, rules_result, rules_problems, fact_result, fact_reasons, passed, approved_at, sent_by, superseded_by, edited_by, sender_id, created_at, structure";
type LeadRow = { id: number; run_id: number; state: string; email: string | null; contact_id: number | null; companies: { name: string } | { name: string }[] | null };
const LEAD_COLUMNS = "id, run_id, state, email, contact_id, companies!outbound_leads_client_id_company_id_fkey(name)";

const emailOf = (c: CheckRow, sender: string | null, stale: boolean): EmailCheck => ({
  id: c.id, subject: c.subject, body: c.body, rules: c.rules_result, problems: texts(c.rules_problems, "message"), fact: c.fact_result, factReasons: texts(c.fact_reasons, "reason"),
  passed: c.passed === true, approvedAt: c.approved_at, sender, at: c.created_at, factIds: factIdsOf(c.structure), stale,
});

// The prospecting email drafts of a workflow version: every ai_draft node in outreach mode, at any depth (branches included)
function outreachDrafts(definition: Json): { id: string; step: number }[] {
  const found: { id: string; step: number }[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!isObject(v)) return;
    const params = isObject(v.params) ? v.params : null;
    if (v.kind === "ai_draft" && params?.mode === "outreach" && typeof v.id === "string" && typeof params.step === "number") found.push({ id: v.id, step: params.step });
    Object.values(v).forEach(walk);
  };
  walk(definition);
  return found;
}
/** Each follow-up's step and the sequence's last step ("step 2 of 3"), from its run's workflow version, read through the member's session. */
async function followupSteps(supabase: Supabase, clientId: number, checks: CheckRow[]): Promise<Map<number, { step: number; steps: number }>> {
  const runIds = [...new Set(checks.map((c) => c.enrollment_id).filter((id): id is number => id !== null))];
  if (runIds.length === 0) return new Map();
  const runs = rowsOf<{ id: number; version_id: number }>(await supabase.from("enrollments").select("id, version_id").eq("client_id", clientId).in("id", runIds), "read the runs");
  const versions = rowsOf<{ id: number; definition: Json }>(
    await supabase.from("workflow_versions").select("id, definition").eq("client_id", clientId).in("id", [...new Set(runs.map((r) => r.version_id))]),
    "read the sequences",
  );
  const out = new Map<number, { step: number; steps: number }>();
  for (const c of checks) {
    const run = runs.find((r) => r.id === c.enrollment_id);
    const drafts = outreachDrafts(versions.find((v) => v.id === run?.version_id)?.definition ?? null);
    const step = drafts.find((d) => d.id === c.node_id)?.step;
    if (step !== undefined) out.set(c.id, { step, steps: Math.max(...drafts.map((d) => d.step), step) });
  }
  return out;
}

// ---------------------------------------------------------------- To review (Screen decision 2)

export type QueueItem = {
  checkId: number; leadId: number; name: string; to: string | null; first: boolean; edited: boolean; state: CheckState; email: EmailCheck;
  step: number | null; steps: number | null; // a follow-up's step in its sequence ("step 2 of 3")
};
export type Queue = { items: QueueItem[]; total: number; followups: number };

/**
 * The drafts To review holds (fix round 1, EN467 B1: chosen in SQL before the limit, outreach_review_queue): first emails a check flagged or
 * a person edited, of Ready or kept leads, and follow-ups whose approval waits; the oldest `limit`, with how many wait in all.
 */
export async function loadReviewQueue(supabase: Supabase, clientId: number, limit = QUEUE_MAX): Promise<Queue> {
  const { data, error } = await supabase.rpc("outreach_review_queue", { p_client_id: clientId, p_limit: limit });
  // another account has no To review (OB001): nothing to read. Its pages are the layout's 404, but Next renders a page beside its layout,
  // so the page's read must not fail first
  if (error?.code === "OB001") return { items: [], total: 0, followups: 0 };
  if (error) throw new Error(`could not read To review (${error.code})`);
  const queue = data as { total: number; followups: number; ids: number[] };
  if (queue.ids.length === 0) return { items: [], total: queue.total, followups: queue.followups };
  const checks = rowsOf<CheckRow>(await supabase.from("outreach_checks").select(CHECK_COLUMNS).eq("client_id", clientId).in("id", queue.ids), "read the drafts")
    .sort((a, b) => queue.ids.indexOf(a.id) - queue.ids.indexOf(b.id));
  const [leads, names, stale, steps] = await Promise.all([
    supabase.from("outbound_leads").select(LEAD_COLUMNS).eq("client_id", clientId).in("id", [...new Set(checks.map((c) => c.lead_id))]),
    senderNames(supabase, clientId, [...new Set(checks.map((c) => c.sender_id).filter((s): s is string => s !== null))]),
    staleChecks(supabase, clientId, checks),
    followupSteps(supabase, clientId, checks),
  ]);
  const leadRows = rowsOf<LeadRow>(leads, "read the leads");
  const items = checks.map((c): QueueItem => {
    const lead = leadRows.find((l) => l.id === c.lead_id);
    return {
      checkId: c.id, leadId: c.lead_id, name: one(lead?.companies)?.name ?? "A business", to: lead?.email ?? null, first: c.step === 1, edited: c.edited_by !== null,
      state: checkState({ rules: c.rules_result, fact: c.fact_result, passed: c.passed === true }),
      email: emailOf(c, c.sender_id ? (names.get(c.sender_id) ?? null) : null, stale.has(c.id)), step: steps.get(c.id)?.step ?? null, steps: steps.get(c.id)?.steps ?? null,
    };
  });
  return { items, total: queue.total, followups: queue.followups };
}

// ---------------------------------------------------------------- the structured editor

export type EditorFact = { id: string; n: number; text: string; date: string; source: string };
/** A phrase the editor offers, with what backs it (fix round 1, B16: the mock's line under each phrase row). */
export type EditorPhrase = PhraseChoice & { backing: string[] };
/** A claim phrase this lead cannot take, and why (B16: the mock's "not offered" line). */
export type NotOffered = { id: string; text: string; why: string };
export type EditorBase = { facts: EditorFact[]; phrases: EditorPhrase[]; subjects: EditorPhrase[]; notOffered: NotOffered[]; problems: NoteProblem[]; footer: string | null };
export type DraftEditor = EditorBase & {
  kind: "open"; checkId: number; leadId: number; runId: number | null; name: string; to: string | null; from: string | null; first: boolean; revision: number; edited: boolean;
  structure: Json; fact: string | null; factReasons: string[]; checkedAt: string; passed: boolean; stale: boolean; step: number | null; steps: number | null;
};
type ReadOnly = { checkId: number; leadId: number; runId: number | null; name: string; to: string | null; email: EmailCheck; first: boolean; step: number | null; steps: number | null };
export type DraftView =
  | DraftEditor
  | { kind: "superseded"; newest: number }
  | ({ kind: "approved" } & ReadOnly)
  | ({ kind: "closed"; leadState: string } & ReadOnly); // B11: a first email whose lead is no longer waiting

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

// What fills each slot, in words (spec "Structured writing": slots fill only from facts or run settings)
const SLOT_WORDS: Record<string, string> = {
  business_name: "The business's name, from its listing",
  first_name: "The contact's first name, from the CRM",
  sender_first_name: "The sender's first name: the person this email goes from",
  trade: "The trade this run looks for",
  area: "The area this run is working",
  n: "How many findings are on this lead",
  previous_send_day: "The day this lead's last email went",
  finding_topic: "What this lead's last email was about",
  colleague_first_name: "The colleague who sent that email",
};
/** What backs a phrase for this lead: each slot's source, the company fact a claim needs, and the finding an offer answers (by its number). */
function backingOf(id: string, text: string, context: DraftContext, facts: EditorFact[]): string[] {
  const phrase = Object.hasOwn(PHRASES, id) ? PHRASES[id as PhraseId] : null;
  const company = phrase?.company?.(context.sheet);
  const companyFact = company ? context.sheet.company.find((f) => f.id === company) : undefined;
  const answered = phrase?.answers
    ? context.sheet.facts.filter((f) => f.kind === "finding" && phrase.answers!.includes(f.key)).map((f) => facts.find((e) => e.id === f.id)).filter((f): f is EditorFact => f !== undefined)
    : [];
  return [
    ...slotsOf(text).filter((s) => s !== "company_name").flatMap((s) => (SLOT_WORDS[s] ? [SLOT_WORDS[s]!] : [])),
    ...(companyFact ? [`Company fact: ${companyFact.value} (${companyFact.source})`] : []),
    ...answered.map((f) => `Needs fact ${f.n}: ${f.text}`),
  ];
}
/** The claim phrases this lead cannot take for want of a company fact, with the words of the fact it needs (EN418). */
function notOfferedFor(context: DraftContext): NotOffered[] {
  const { sheet } = context;
  const out: NotOffered[] = [];
  if (sheet.trade && sheet.area && !phraseAvailable("intro_local", sheet.company, sheet)) {
    out.push({ id: "intro_local", text: `We work with ${sheet.trade.name} businesses around ${sheet.area.name}.`,
      why: `no company fact says Trifecta has a current ${sheet.trade.name} client around ${sheet.area.name}` });
  }
  for (const id of ["offer_answering", "offer_booking", "offer_messages", "offer_reviews"] as const) {
    const phrase = PHRASES[id];
    const answers = sheet.facts.some((f) => f.kind === "finding" && phrase.answers?.includes(f.key));
    if (answers && !phraseAvailable(id, sheet.company, sheet)) {
      out.push({ id, text: phrase.text.replace("{trade}", sheet.trade?.name ?? "{trade}"), why: "no company fact says Trifecta delivers this today" });
    }
  }
  return out;
}
function editorBase(context: DraftContext, checked: ChecksResult, choices: { phrases: PhraseChoice[]; subjects: PhraseChoice[] }): EditorBase {
  const facts = editorFacts(context);
  const withBacking = (c: PhraseChoice): EditorPhrase => ({ ...c, backing: backingOf(c.id, c.text, context, facts) });
  return {
    facts, phrases: choices.phrases.map(withBacking), subjects: choices.subjects.map(withBacking), notOffered: notOfferedFor(context), problems: checked.rules,
    footer: checked.rendered?.footer ?? null,
  };
}

/**
 * A draft as the editor opens it: its newest words and bindings, the Rules check run again now, its Fact check as stored. Task R6d-2: with
 * `kind` "answer", an answer to a prospect's reply instead (read-only once it went; approved only by a person's Send on Replies).
 */
export async function loadDraftEditor(supabase: Supabase, db: ScopedDb, clientId: number, checkId: number, kind: "draft" | "answer" = "draft"): Promise<DraftView> {
  const { data, error } = await supabase.from("outreach_checks").select(`${CHECK_COLUMNS}, kind`).eq("client_id", clientId).eq("id", checkId).maybeSingle();
  if (error) throw new Error(`could not read the draft (${error.code})`);
  const row = data as (CheckRow & { kind: string }) | null;
  if (!row || row.kind !== kind) notFound();
  if (row.superseded_by !== null) return { kind: "superseded", newest: row.superseded_by };
  const [leads, stale, steps] = await Promise.all([
    supabase.from("outbound_leads").select(LEAD_COLUMNS).eq("client_id", clientId).eq("id", row.lead_id),
    staleChecks(supabase, clientId, [row]),
    followupSteps(supabase, clientId, [row]),
  ]);
  const lead = rowsOf<LeadRow>(leads, "read the lead")[0];
  const shared = {
    checkId, leadId: row.lead_id, runId: lead?.run_id ?? null, name: one(lead?.companies)?.name ?? "A business", to: lead?.email ?? null, first: row.step === 1,
    step: steps.get(row.id)?.step ?? null, steps: steps.get(row.id)?.steps ?? null,
  };
  const readOnly = async () => {
    const names = await senderNames(supabase, clientId, row.sender_id ? [row.sender_id] : []);
    return emailOf(row, row.sender_id ? (names.get(row.sender_id) ?? null) : null, stale.has(row.id));
  };
  if (kind === "answer" ? await answerWent(supabase, clientId, row.id) : row.approved_at !== null || row.sent_by !== null) return { kind: "approved", ...shared, email: await readOnly() };
  if (row.step === 1 && lead && lead.state !== "ready" && lead.state !== "kept") return { kind: "closed", leadState: lead.state, ...shared, email: await readOnly() };
  const { context } = await draftForPerson(supabase, db, { clientId, checkId, structure: row.structure });
  const checked = await runChecks({ structure: row.structure, ...context });
  return {
    kind: "open", ...editorBase(context, checked, phraseChoices(context)), ...shared, from: context.render.sender?.name ?? null, revision: row.revision,
    edited: row.edited_by !== null, structure: row.structure, fact: row.fact_result, factReasons: texts(row.fact_reasons, "reason"), checkedAt: row.created_at,
    passed: row.passed === true, stale: stale.has(row.id),
  };
}

// Task R6d-2: whether an answer went (or may have): a message of it that was not refused
async function answerWent(supabase: Supabase, clientId: number, checkId: number): Promise<boolean> {
  const { count, error } = await supabase.from("messages").select("id", { count: "exact", head: true }).eq("client_id", clientId).eq("check_id", checkId)
    .in("status", ["sending", "sent", "delivered", "unknown", "demo"]);
  if (error) throw new Error(`could not read whether the answer went (${error.code})`);
  return (count ?? 0) > 0;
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
    await supabase.from("outbound_leads").select(`${LEAD_COLUMNS}, contacts!outbound_leads_client_id_contact_id_fkey(first_name)`).eq("client_id", clientId).in("id", notes.map((n) => n.lead_id)),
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
  const lead = rowsOf<LeadRow>(await supabase.from("outbound_leads").select(LEAD_COLUMNS).eq("client_id", clientId).eq("id", leadId), "read the lead")[0];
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
  fact: string | null; factReasons: string[]; passed: boolean; sent: boolean; saved: boolean;
};

/** A lead's LinkedIn note as the editor opens it: the saved one, or a start (a greeting, the introduction and the offer to send the findings). */
export async function loadNoteEditor(supabase: Supabase, db: ScopedDb, clientId: number, leadId: number): Promise<NoteEditor> {
  await ownAccount(supabase, clientId);
  const lead = await leadOf(supabase, clientId, leadId);
  const saved = rowsOf<NoteDb>(await supabase.from("linkedin_notes").select(NOTE_COLUMNS).eq("client_id", clientId).eq("lead_id", leadId), "read the note")[0] ?? null;
  const empty = { facts: [], phrases: [], subjects: [], notOffered: [], problems: [], footer: null };
  const header = { leadId, name: lead.name, profileUrl: saved?.profile_url ?? "", note: saved?.note ?? null, fact: saved?.fact_result ?? null,
    factReasons: saved ? texts(saved.fact_reasons, "reason") : [], passed: saved?.passed === true, sent: saved?.sent_at != null, saved: saved !== null };
  if (lead.contactId === null) return { ...empty, ...header, firstName: null, noContact: true, structure: { sentences: [] } };
  const context = await outreachContext(db, leadId, 1);
  const choices = { phrases: phraseChoices(context).phrases.filter((p) => !NOT_IN_NOTES.has(p.id)), subjects: [] };
  // the first of `ids` this lead can take (greet_name before greet_team: a person's first name when it is known)
  const pick = (...ids: string[]) => ids.flatMap((id) => choices.phrases.filter((p) => p.id === id)).slice(0, 1).map((p) => ({ phrase: p.id, slots: p.slots }));
  const start = [...pick("greet_name", "greet_team"), ...pick("intro"), ...pick("ask_send")];
  const structure = (isObject(saved?.structure) && Array.isArray(saved.structure.sentences) ? saved.structure : { sentences: start }) as { sentences: NoteSentence[] };
  const checked = await checkNote(context, structure.sentences);
  const editor = editorBase(context, { structure: null, rendered: null, rules: [], fact: "pending", factReasons: [], factInputSha: null }, choices);
  return { ...header, ...editor, problems: checked.problems, firstName: context.sheet.contactFirstName, noContact: false, structure };
}

/** The member's session reads the lead and the account is Trifecta's own; then the lead's context through the service role. */
export async function noteContext(supabase: Supabase, db: ScopedDb, clientId: number, leadId: number): Promise<DraftContext> {
  await ownAccount(supabase, clientId);
  const lead = await leadOf(supabase, clientId, leadId);
  if (lead.contactId === null) throw Object.assign(new Error("no contact"), { code: "NO_CONTACT" });
  return outreachContext(db, leadId, 1);
}

/**
 * Saves a note with its checks, run here (the Rules check, then the Fact check as a person's save runs it). Fix round 1 (EN467, B3): a note
 * with no words, or over 300 characters, is not stored; its problems come back in words, and a note is never cut.
 */
// a note is marked sent, not approved: the Fact check's "could not run" in a note's words (fix round 1, EN467 B8)
export const NOTE_UNAVAILABLE = "The Fact check could not run, so this note cannot be marked sent yet. Check it again.";
export async function saveNote(supabase: Supabase, db: ScopedDb, clientId: number, input: { leadId: number; profileUrl: string; sentences: NoteSentence[]; userId: string }) {
  const context = await noteContext(supabase, db, clientId, input.leadId);
  const checked = await checkNote(context, input.sentences, await saveFactCheck(supabase, db, clientId));
  if (!checked.note || checked.note.length > NOTE_MAX) return { noteId: null, problems: checked.problems };
  const { data, error } = await db.rpc("linkedin_note_save", {
    p_lead_id: input.leadId, p_profile_url: input.profileUrl, p_structure: { sentences: input.sentences } as Json, p_note: checked.note,
    p_rules_problems: checked.problems as Json, p_fact_result: (checked.fact?.result ?? null) as string,
    p_fact_reasons: (checked.fact?.reasons ?? []).map((r) => (r === FACT_UNAVAILABLE ? NOTE_UNAVAILABLE : r)) as Json, p_saved_by: input.userId,
  });
  if (error || data === null) throw Object.assign(new Error("could not save the note"), { code: error?.code });
  return { noteId: data as number, problems: checked.problems };
}

