"use server";

// Task RXc-1 (spec rx-receptionist-spec.md §8.6, §15.2 to §15.4): Settings, Receptionist, Knowledge. Owners and admins add questions and
// answers, notes and pages of the client's own website, turn them on or off, read a page again and remove anything; the definer functions
// check again (RC001, RC010, RC011, RC014) and staff can only add questions and notes, off. Zod first; then the word checks every stored fact
// passes (RC009: no price, amount, link, email, phone number, promise, tool or AI word, vendor, "bot"), field by field, before the database;
// a page is read here (the audit's reader, with the member's session checked first: owners and admins only) and only its kept sentences
// are saved.
// Task RXc-2 (spec §8.6): "Add this answer" on a knowledge gap passes the same checks, then its definer saves the answer through
// receptionist_knowledge_save and marks the gap answered, in one transaction; Dismiss takes a gap off the list (owners and admins).
import { refresh } from "next/cache";
import { z } from "zod";
import { siteReader } from "@/lib/business-audit/services";
import { isPlatformHost } from "@/lib/business-audit/reader";
import { normaliseAuditUrl, siteHost } from "@/lib/business-audit/parse";
import { claimProblems } from "@/lib/funding/claims";
import { entryProblem, readPage } from "@/lib/receptionist/knowledge";
import { ANSWER_MAX, KNOWLEDGE_MAX_CRAWL_DELAY_MS, NOTE_MAX, PAGES_MAX, QUESTION_MAX, readFailureWords, type Refresh, TITLE_MAX } from "@/lib/receptionist/knowledge-words";
import { attempt, begin, CODE_MESSAGES, dbFailure, fail, invalid, recordId, requireClientAdmin, type Supabase } from "./common";
import type { ActionResult } from "./result";

const READ_BUDGET_MS = 45_000; // [A] the page's own Server Action runs up to 60 s (maxDuration); a request whose turn comes later is not made

const done = <T>(data: T): ActionResult<T> => {
  refresh();
  return { ok: true, data };
};

// Plain text: line breaks are kept in a body, a tab is a space, and no other control character is taken.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;
const line = (max: number) =>
  z.string().overwrite((v) => v.replace(/\t/g, " ").trim()).max(max, `Use ${max} characters or fewer`).refine((v) => !/[\r\n]/.test(v) && !CONTROL.test(v), "Use one line of text");
const text = (max: number) =>
  z.string().overwrite((v) => v.replace(/\r\n?/g, "\n").replace(/\t/g, " ").trim()).max(max, `Use ${max} characters or fewer`).refine((v) => !CONTROL.test(v), "Use plain text");
const refreshChoice = z.enum(["weekly", "monthly", "never"] satisfies Refresh[], "Choose how often it is read again");

const entrySchema = z
  .object({
    clientId: recordId(),
    id: recordId().nullish(),
    kind: z.enum(["faq", "note"]),
    title: line(TITLE_MAX).optional(),
    question: line(QUESTION_MAX).optional(),
    body: text(NOTE_MAX),
    on: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "faq" && !v.question) ctx.addIssue({ code: "custom", path: ["question"], message: "Write the question" });
    if (!v.body) ctx.addIssue({ code: "custom", path: ["body"], message: v.kind === "faq" ? "Write the answer" : "Write the note" });
    if (v.kind === "faq" && v.body.length > ANSWER_MAX) ctx.addIssue({ code: "custom", path: ["body"], message: `Use ${ANSWER_MAX} characters or fewer` });
  });

// Why a text fails the checks, in words: a promise or a tool word as claimProblems names it, else the kind of problem.
const WORDS = {
  vendor: "Answers can't name other companies' software.",
  bot: 'Answers can\'t say "bot" or "robot".',
  amount: "Answers can't hold prices or amounts of money.",
  link: "Answers can't hold links, email addresses or phone numbers.",
  money: "Answers can't hold discounts, specials, offers, percentages or financing.", // Ruling EN584 (C1)
} as const;
function problemWords(value: string, business: string, funding: boolean): string | null {
  const problem = entryProblem([value], business, funding);
  if (problem === null) return null;
  return problem === "claims" ? (claimProblems(value)[0] ?? CODE_MESSAGES.RC009!) : WORDS[problem];
}
// Every field's problem in words, refused before the database (RC009).
function checkWords(fields: Record<string, string>, client: { name: string; pack_key: string | null }): void {
  const errors = Object.fromEntries(Object.entries(fields).flatMap(([field, value]) => {
    const words = problemWords(value, client.name, client.pack_key === "funding"); // C600 fix 2b: a bare figure counts only on funding
    return words ? [[field, words]] : [];
  }));
  if (Object.keys(errors).length > 0) throw invalid(errors);
}

const clientOf = async (supabase: Supabase, clientId: number) => {
  const { data, error } = await supabase.from("clients").select("name, agency_id, pack_key").eq("id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the business");
  if (!data) throw fail("Client not found.");
  return data;
};

// Fix round 1 (EN537, m2): a site on the agency's opt-out list (the audit's: the same bot), or a host under it, is never read (BA002). Owners
// and admins read the list (its row-level security); the database refuses the save as well.
async function optedOut(supabase: Supabase, agencyId: number, url: string): Promise<boolean> {
  const { data, error } = await supabase.from("business_audit_optouts").select("domain").eq("agency_id", agencyId);
  if (error) throw dbFailure(error, "read the sites that asked not to be read");
  const host = siteHost(url);
  return (data ?? []).some((o) => host === o.domain || host.endsWith(`.${o.domain}`));
}

// Fix round 1 (EN537, I2): a site's Crawl-delay is waited for at most 30 s [A]
const reader = () => siteReader({ maxCrawlDelayMs: KNOWLEDGE_MAX_CRAWL_DELAY_MS });

// The definers' refusals in words; the rest as dbFailure says them.
const knowledgeFailure = (error: { code?: string; message?: string }, what: string) =>
  error.code === "P0002"
    ? fail("That entry is no longer there. Reload the page.")
    : error.code === "23505"
      ? fail("That page is already in the knowledge base.")
      : dbFailure(error, what);

/** Adds a question and answer or a note (no id), or changes one; staff's new entries are saved off (the database decides). Returns its id. */
export async function saveKnowledgeEntry(input: z.input<typeof entrySchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(entrySchema, input);
    const client = await clientOf(supabase, data.clientId);
    checkWords(data.kind === "faq" ? { question: data.question ?? "", body: data.body } : { title: data.title ?? "", body: data.body }, client);
    const { data: id, error } = await supabase.rpc("receptionist_knowledge_save", {
      p_client_id: data.clientId,
      p_id: (data.id ?? null) as number, // the generated types call every argument non-null; null adds one
      p_kind: data.kind,
      p_title: (data.kind === "note" ? data.title || null : null) as string,
      p_question: (data.kind === "faq" ? data.question! : null) as string,
      p_body: data.body,
      p_source_url: null as unknown as string,
      p_refresh: null as unknown as string,
      p_on: data.on,
    });
    if (error) throw knowledgeFailure(error, "save the entry");
    return done({ id: id as number });
  });
}

const pageSchema = z.object({ clientId: recordId(), url: z.string().trim().max(2048, "Use a shorter address"), refresh: refreshChoice });

/**
 * Reads a page of the client's own website and adds what passes the checks. Refused before any read: an address that is not a web page's,
 * another site than the pages already added (RC011), a shared host (a platform, a directory, a site builder's own domain; RC011), a 21st
 * page (RC010), or a site that asked not to be read (BA002, fix round 1). A page that cannot be read, or gives nothing usable, is not added: the words say why.
 */
export async function addKnowledgePage(input: z.input<typeof pageSchema>): Promise<ActionResult<{ id: number; title: string | null; kept: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(pageSchema, input);
    await requireClientAdmin(supabase, userId, data.clientId);
    const url = normaliseAuditUrl(data.url);
    if (!url) throw invalid({ url: "Enter the page's web address, like yourbusiness.com/services" });
    if (isPlatformHost(new URL(url).hostname)) throw invalid({ url: CODE_MESSAGES.RC011! });
    const [client, pages] = await Promise.all([
      clientOf(supabase, data.clientId),
      supabase.from("receptionist_knowledge").select("source_url").eq("client_id", data.clientId).eq("kind", "page"),
    ]);
    if (pages.error) throw dbFailure(pages.error, "read the pages");
    const added = pages.data ?? [];
    if (added.some((p) => p.source_url && siteHost(p.source_url) !== siteHost(url))) throw invalid({ url: CODE_MESSAGES.RC011! });
    if (added.length >= PAGES_MAX) throw fail(CODE_MESSAGES.RC010!);
    if (await optedOut(supabase, client.agency_id, url)) throw invalid({ url: CODE_MESSAGES.BA002! });
    const read = await readPage(reader(), url, client.name, Date.now() + READ_BUDGET_MS, client.pack_key === "funding");
    if (!read.ok) throw invalid({ url: readFailureWords(read.code) });
    const { data: id, error } = await supabase.rpc("receptionist_knowledge_save", {
      p_client_id: data.clientId,
      p_id: null as unknown as number,
      p_kind: "page",
      p_title: read.title as string,
      p_question: null as unknown as string,
      p_body: read.body,
      p_source_url: read.url,
      p_refresh: data.refresh,
      p_on: true,
    });
    if (error) throw knowledgeFailure(error, "add the page");
    return done({ id: id as number, title: read.title, kept: read.body.length });
  });
}

const entryRef = z.object({ clientId: recordId(), id: recordId() });

/** Reads a page again now and keeps the new text (on or off as it was). A failed read changes nothing and says why. */
export async function readKnowledgePageAgain(input: z.input<typeof entryRef>): Promise<ActionResult<{ title: string | null; kept: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(entryRef, input);
    await requireClientAdmin(supabase, userId, data.clientId);
    const [client, page] = await Promise.all([
      clientOf(supabase, data.clientId),
      supabase.from("receptionist_knowledge").select("source_url, refresh, status").eq("client_id", data.clientId).eq("id", data.id).eq("kind", "page").maybeSingle(),
    ]);
    if (page.error) throw dbFailure(page.error, "read the page");
    if (!page.data?.source_url) throw fail("That entry is no longer there. Reload the page.");
    if (await optedOut(supabase, client.agency_id, page.data.source_url)) throw fail(CODE_MESSAGES.BA002!);
    const read = await readPage(reader(), page.data.source_url, client.name, Date.now() + READ_BUDGET_MS, client.pack_key === "funding");
    if (!read.ok) throw fail(readFailureWords(read.code));
    const { error } = await supabase.rpc("receptionist_knowledge_save", {
      p_client_id: data.clientId,
      p_id: data.id,
      p_kind: "page",
      p_title: read.title as string,
      p_question: null as unknown as string,
      p_body: read.body,
      p_source_url: page.data.source_url, // a page keeps the address it was added with
      p_refresh: page.data.refresh as string,
      p_on: page.data.status !== "off",
    });
    if (error) throw knowledgeFailure(error, "save the page");
    return done({ title: read.title, kept: read.body.length });
  });
}

const setSchema = z.object({ clientId: recordId(), id: recordId(), on: z.boolean().optional(), refresh: refreshChoice.optional() });

/** Turns an entry on or off, or sets how often a page is read again. */
export async function setKnowledgeEntry(input: z.input<typeof setSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(setSchema, input);
    const { error } = await supabase.rpc("receptionist_knowledge_set", {
      p_client_id: data.clientId,
      p_id: data.id,
      p_on: (data.on ?? null) as boolean,
      p_refresh: (data.refresh ?? null) as string,
    });
    if (error) throw knowledgeFailure(error, "change the entry");
    return done(true as const);
  });
}

/** Removes an entry for good. */
export async function removeKnowledgeEntry(input: z.input<typeof entryRef>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(entryRef, input);
    const { error } = await supabase.rpc("receptionist_knowledge_remove", { p_client_id: data.clientId, p_id: data.id });
    if (error) throw knowledgeFailure(error, "remove the entry");
    return done(true as const);
  });
}

// ---------------------------------------------------------------- the gaps (Task RXc-2)

const GAP_CLOSED = "That question was already answered or dismissed. Reload the page.";
const gapFailure = (error: { code?: string; message?: string }, what: string) => (error.code === "P0002" ? fail(GAP_CLOSED) : knowledgeFailure(error, what));

const gapAnswerSchema = z
  .object({ clientId: recordId(), gapId: recordId(), question: line(QUESTION_MAX), body: text(ANSWER_MAX) })
  .superRefine((v, ctx) => {
    if (!v.question) ctx.addIssue({ code: "custom", path: ["question"], message: "Write the question" });
    if (!v.body) ctx.addIssue({ code: "custom", path: ["body"], message: "Write the answer" });
  });

/** "Add this answer": the question as the owner words it and its answer, checked as every knowledge entry (RC009), saved as a question and
 *  answer (on; staff's off, as the knowledge save decides) and the gap marked answered, in one transaction. Returns the entry's id. */
export async function answerKnowledgeGap(input: z.input<typeof gapAnswerSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(gapAnswerSchema, input);
    checkWords({ question: data.question, body: data.body }, await clientOf(supabase, data.clientId));
    const { data: id, error } = await supabase.rpc("receptionist_gap_answer", { p_client_id: data.clientId, p_id: data.gapId, p_question: data.question, p_answer: data.body });
    if (error) throw gapFailure(error, "save the answer");
    return done({ id: id as number });
  });
}

/** Takes a question off the gaps list (owners and admins; the database decides). */
export async function dismissKnowledgeGap(input: z.input<typeof entryRef>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(entryRef, input);
    const { error } = await supabase.rpc("receptionist_gap_dismiss", { p_client_id: data.clientId, p_id: data.id });
    if (error) throw gapFailure(error, "dismiss the question");
    return done(true as const);
  });
}
