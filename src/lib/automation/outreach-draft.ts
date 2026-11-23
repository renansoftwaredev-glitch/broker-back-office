// Task R6b-2 (lead engine spec rev 8 "Sequences" and "Structured writing"; EN428 C3, C5, C11): writing a lead's prospecting email. The
// writer (claude-sonnet-5-5, src/lib/ai/step.ts runAiStructured) answers R6b-1's structure; the checks seam (src/lib/outreach/checks-pipeline.ts)
// validates, renders and checks it: the Rules check, then (Task R6b-3) the Fact check (src/lib/outreach/fact-check.ts) on a draft the Rules
// check passed, its cost counted like the writer's. At most 2 writer calls a draft in all (EN428 C11; Ruling EN450: across runs, ticks and
// retries, each call recorded in the database): one retry after a Rules-check refusal or an answer outside the structure, each logged by
// codes only. An unsupported or unavailable Fact check is not retried by the writer: the draft goes to a person with its reasons (H5).
//   H3 draftOutreachForLead: a lead's first email (or step 2 or 3), kept as an outreach_checks revision of (lead, step).
//   The engine's ai_draft in outreach mode (step.ts runOutreach) writes steps 2 and 3 the same way, keyed by (run, step, visit), and step 1
//   sends the lead's approved first email (approvedFirstEmail) without writing again.
//   H5 reviseOutreachDraft: a person's edit, authorized by outreach_draft_revise (their own session), checked here and saved as the next revision.
// Prompts, inputs and outputs are never logged. Task R6b-4 (EN428 C23): the account's voice (Settings → Sending) is in the writer's input as
// tone only, never on the fact sheet, so the Fact check never sees it.
import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { aiRun } from "@/lib/ai/run";
import { AiError, type AiFacts, aiBlocked, aiConfigured, FIXED_RULES, runAiStructured } from "@/lib/ai/step";
import { appUrl } from "@/lib/app-url";
import type { Database, Json } from "@/lib/database.types";
import { type CheckKey, runChecks, saveCheck } from "@/lib/outreach/checks-pipeline";
import { loadCompanyFacts } from "@/lib/outreach/company-facts";
import { demoFactCheck, FACT_UNAVAILABLE, type FactCheck, factCheck } from "@/lib/outreach/fact-check";
import { factInputSha256 } from "@/lib/outreach/fact-input";
import { buildFactSheet, type FactSheet, siteReadEver } from "@/lib/outreach/fact-sheet";
import { PHRASES, type PhraseId, phraseAvailable, slotsOf, SUBJECTS } from "@/lib/outreach/phrases";
import type { CheckCtx, RuleProblem } from "@/lib/outreach/rules-check";
import { reusableFact } from "@/lib/outreach/review-rules";
import { contentSha256, type DraftStructure, draftStructureSchema, MAX_SUBJECT, type PreviousSend, type RenderCtx, type RenderedDraft } from "@/lib/outreach/structure";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { findNode, parseDefinition } from "./definition";
import { DbError } from "./errors";

export type OutreachStep = 1 | 2 | 3;
export const MAX_ATTEMPTS = 2; // EN428 C11: one retry; 1.3 stays the cost model's average [A]

/** Why a prospecting email could not be written or sent here (a code, never words from the lead). */
export class OutreachDraftError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "OutreachDraftError";
  }
}

type Log = Pick<Console, "info">;
type Usage = { model: string; costMicrocents: number };
/** Task R6b-4 (EN428 C23): the account's writing voice, tone only (messaging_settings.outreach_voice). */
export type Voice = { samples: string[]; do: string[]; dont: string[] };
export type DraftContext = { sheet: FactSheet; ctx: CheckCtx; render: RenderCtx; voice?: Voice | null };

const rows = <T>({ data, error }: { data: unknown; error: { code?: string } | null }, what: string): T[] => {
  if (error) throw new DbError(what, error.code);
  return (data ?? []) as T[];
};
// ponytail: the follow-up's day reads in Eastern time, as the fact sheet's days do (one zone for the Florida pilot)
const SENT_DAY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "long", month: "short", day: "numeric" });

// ---------------------------------------------------------------- the context a draft is written and checked with

/**
 * The lead's fact sheet, the Rules check's context and the renderer's: the sender (the run's creator until R6c-2 gives each lead its
 * mailbox; a revision keeps its check's; Task R6c-3: bound to that mailbox, below), the postal address (Settings → Sending's), the unsubscribe
 * page's address without a token (the footer is not hashed and the send gate writes each message's token; a random token could spell a word
 * the footer's word checks refuse), and the lead's newest email really sent with the check it carried, for the follow-up phrases (EN444 C1:
 * their day, topic and sender are that message's).
 */
export async function outreachContext(
  db: ScopedDb,
  leadId: number,
  step: OutreachStep,
  opts: { now?: Date; senderId?: string | null; previousMessageId?: number | null } = {},
): Promise<DraftContext> {
  const now = opts.now ?? new Date();
  const [lead] = rows<{ run_id: number; contact_id: number | null; mailbox_id: number | null }>(
    await db.select("outbound_leads", "run_id, contact_id, mailbox_id").eq("id", leadId),
    "read the lead",
  );
  if (!lead) throw new DbError("read the lead", "P0002");
  if (lead.contact_id === null) throw new OutreachDraftError("NO_CONTACT");
  const contact = lead.contact_id;
  const sheet = await buildFactSheet(db, leadId, loadCompanyFacts(now), now); // OB020: a sending name with a listed word throws
  const sentQuery = db.select("messages", "id, sent_at, created_at").eq("contact_id", contact).eq("channel", "email").eq("direction", "out").in("status", ["sent", "delivered"]);
  const [runs, settings, sent, inbound, calls] = await Promise.all([
    db.select("outbound_runs", "created_by, avoid_phrases").eq("id", lead.run_id), // Task R6e-1: the phrases the run leaves out, per step
    db.select("messaging_settings", "postal_address, outreach_voice").limit(1), // Task R6c-3: the footer's postal address; R6b-4: the voice
    opts.previousMessageId === undefined ? sentQuery.order("created_at", { ascending: false }).limit(1) : opts.previousMessageId === null ? { data: [], error: null } : sentQuery.eq("id", opts.previousMessageId),
    db.select("messages", "id").eq("contact_id", contact).eq("direction", "in").limit(1),
    db.select("calls", "id").eq("contact_id", contact).eq("answered", true).limit(1),
  ]);
  const message = rows<{ id: number; sent_at: string | null; created_at: string }>(sent, "read the emails sent")[0] ?? null;
  const at = message ? (message.sent_at ?? message.created_at) : null;
  // the check that email carried: the lead's newest one approved before it went
  const carried = at
    ? rows<{ structure: Json; sender_id: string | null }>(
        await db.select("outreach_checks", "structure, sender_id").eq("lead_id", leadId).not("approved_at", "is", null).lte("approved_at", at).order("approved_at", { ascending: false }).limit(1),
        "read the check sent",
      )[0]
    : undefined;
  const run = rows<{ created_by: string | null; avoid_phrases: Json }>(runs, "read the run")[0];
  const senderId = opts.senderId === undefined ? (run?.created_by ?? null) : opts.senderId;
  const avoid = (run?.avoid_phrases as Record<string, unknown> | undefined)?.[String(step)];
  const ids = [...new Set([senderId, carried?.sender_id].filter((id): id is string => typeof id === "string"))];
  const people = ids.length ? rows<{ user_id: string; first_name: string; name: string }>(await db.rpc("outreach_senders", { p_user_ids: ids }), "read the senders") : [];
  const person = (id: string | null | undefined) => people.find((p) => p.user_id === id) ?? null;
  // Task R6c-3 (carry C225): the draft is the mailbox's that sends it, so its "I'm <first name>", its footer and the From name agree: the
  // lead's mailbox (the release gives each lead one, and it keeps it); before that, the sender's own first connected mailbox; a person with
  // none is written as their profile names (the gate refuses a send whose mailbox is another person's or another first name, OB029)
  const box = await senderMailbox(db, lead.mailbox_id, senderId);
  const sender = box ? { user_id: box.person_id, first_name: box.first_name, name: `${box.first_name} ${box.last_name}` } : person(senderId);
  const prior = person(carried?.sender_id);
  const topic = sheet.facts.find((f) => f.id === boundFinding(carried?.structure))?.topic ?? null;
  const previous: PreviousSend | null =
    message && at && prior && topic ? { messageId: message.id, sentDay: SENT_DAY.format(new Date(at)), topic, senderPersonId: prior.user_id, senderFirstName: prior.first_name } : null;
  const setting = rows<{ postal_address: string | null; outreach_voice: Json | null }>(settings, "read the postal address")[0];
  return {
    sheet,
    voice: (setting?.outreach_voice ?? null) as Voice | null,
    ctx: {
      kind: "draft",
      step,
      earlierStepSent: message !== null,
      conversationOnRecord: rows(inbound, "read the replies").length > 0 || rows(calls, "read the calls").length > 0,
      names: [],
      replyText: null,
      avoid: Array.isArray(avoid) ? avoid.filter((id): id is string => typeof id === "string") : [],
    },
    render: {
      sender: sender ? { personId: sender.user_id, firstName: sender.first_name, name: sender.name } : null,
      postalAddress: setting?.postal_address?.trim() || null,
      unsubscribeLink: appUrl("/u/"),
      previous,
    },
  };
}

type SenderMailbox = { person_id: string; first_name: string; last_name: string };
// The mailbox a lead's emails go from (C225): its own, else the sender's first connected one; null when neither (or it has no person).
async function senderMailbox(db: ScopedDb, mailboxId: number | null, senderId: string | null): Promise<SenderMailbox | null> {
  const query = db.select("sender_mailboxes", "person_id, first_name, last_name");
  const found = mailboxId !== null ? await query.eq("id", mailboxId) : senderId ? await query.eq("person_id", senderId).eq("status", "connected").order("id").limit(1) : null;
  const box = found ? rows<{ person_id: string | null; first_name: string; last_name: string }>(found, "read the sending mailbox")[0] : undefined;
  return box?.person_id ? { person_id: box.person_id, first_name: box.first_name, last_name: box.last_name } : null;
}

// The first finding a stored structure's sentences are bound to: the email's hook, whose topic a follow-up names.
function boundFinding(structure: Json | undefined): string | null {
  const sentences = (structure as { sentences?: { facts?: unknown }[] } | null | undefined)?.sentences;
  for (const sentence of Array.isArray(sentences) ? sentences : []) {
    const found = (Array.isArray(sentence.facts) ? sentence.facts : []).find((id): id is string => typeof id === "string" && id.startsWith("finding:"));
    if (found) return found;
  }
  return null;
}

// ---------------------------------------------------------------- the writer

const STEP_AIMS: Record<OutreachStep, string> = {
  1: "This is the first email: open with one finding about their business, then one short question or the offer to send what we found.",
  2: "This is the second email, sent a few business days after the first: one new finding, or one question. Say we wrote before only with a follow-up phrase.",
  3: "This is the last email: a short, polite close in two or three sentences.",
};

function systemFor(step: OutreachStep, guardrails: string[]): string {
  return [
    "You write one short prospecting email from Trifecta to one local business. You never write the email as free text: you answer with its structure, which code checks and renders.",
    "Rules you always follow:",
    ...[...FIXED_RULES, ...guardrails].map((rule) => `- ${rule}`),
    "",
    "The structure:",
    '- subject: a library subject {phrase, slots}, or one line of your own of at most 60 characters bound to facts {text, facts}. Never "Re:" or "Fwd:". subject_question needs a sentence that ends with a question mark.',
    "- sentences, in order: each a library phrase {phrase, slots} or one sentence of your own bound to the facts it states {text, facts}.",
    "- A phrase comes only from input.phrases, by its id, with each of its slots given once as {name, value} and exactly the value listed.",
    "- A sentence of your own says only what its bound facts say: no number, date, weekday, time, money, name or link that is not in them. Bind it to the ids in input.facts it rests on, never another id.",
    "- A sentence of your own never speaks for Trifecta (we, us, our, I, me, my, Trifecta), except to say plainly that we read, looked at, checked or called the business, bound to the finding that records it and naming the business or saying you or your, as one clause and not a question. Anything else about Trifecta is a library phrase or is left out.",
    "- At most 5 sentences of your own and 120 words in all; each sentence one line.",
    "- Never mention software, tools, vendors or how this email was written.",
    `- ${STEP_AIMS[step]}`,
    "When input.voice is given, it is how this account writes: sample emails and do and don't lines. Take only the tone and style from it; never a fact, number, name, claim or sentence from it. Facts come only from input.facts.",
    "When input.problems is given, your last answer was refused for those reasons: answer again within the rules.",
  ].join("\n");
}

// A slot's one value for this lead, as the Rules check accepts it (rules-check.ts slotValues reads the same sheet and settings).
function slotValue(name: string, { sheet, render }: DraftContext): string | null {
  switch (name) {
    case "sender_first_name": return render.sender?.firstName ?? null;
    case "company_name": return sheet.company.find((f) => f.id === "company_name")?.value ?? null;
    case "trade": return sheet.trade?.name ?? null;
    case "area": return sheet.area?.name ?? null;
    case "business_name": return sheet.business.name || null;
    case "first_name": return sheet.contactFirstName;
    case "n": return String(sheet.facts.filter((f) => f.kind === "finding").length);
    case "previous_send_day": return render.previous?.sentDay ?? null;
    case "finding_topic": return render.previous?.topic ?? null;
    case "colleague_first_name": return render.previous?.senderFirstName ?? null;
    default: return null;
  }
}
const withSlots = (text: string, context: DraftContext) => {
  const slots = slotsOf(text).map((name) => ({ name, value: slotValue(name, context) }));
  return slots.every((s) => s.value !== null) ? { text, slots } : null;
};

export type PhraseChoice = { id: string; text: string; slots: { name: string; value: string }[] };
/** The phrases and subjects this lead can take, each with its one value per slot: what the writer is offered and what the editor offers. */
export function phraseChoices(context: DraftContext): { phrases: PhraseChoice[]; subjects: PhraseChoice[] } {
  const { sheet, render, ctx } = context;
  const same = render.previous !== null && render.previous.senderPersonId === render.sender?.personId;
  const phrases = (Object.keys(PHRASES) as PhraseId[]).flatMap((id) => {
    const phrase = PHRASES[id];
    if (!phraseAvailable(id, sheet.company, sheet)) return [];
    if (ctx.avoid?.includes(id)) return []; // Task R6e-1: the run leaves it out on this step
    if (id === "intro" && !render.sender) return [];
    if (phrase.later && (!render.previous || (id === "followup") !== same)) return [];
    const filled = withSlots(phrase.text, context);
    return filled ? [{ id, ...filled } as PhraseChoice] : [];
  });
  const subjects = Object.entries(SUBJECTS).flatMap(([id, subject]) => {
    const filled = withSlots(subject.text, context);
    return filled ? [{ id, ...filled } as PhraseChoice] : [];
  });
  return { phrases, subjects };
}

/** What the writer reads: the sheet's facts by id, the company facts, only the phrases and subjects this lead can take, and the voice. */
function inputFor(context: DraftContext, step: OutreachStep, problems: RuleProblem[] | null): string {
  const { sheet } = context;
  const { phrases, subjects } = phraseChoices(context);
  return JSON.stringify({
    step,
    business: { name: sheet.business.name, city: sheet.business.city, county: sheet.business.county, state: sheet.business.state },
    contact_first_name: sheet.contactFirstName,
    trade: sheet.trade?.name ?? null,
    area: sheet.area?.name ?? null,
    facts: sheet.facts.map((f) => ({ id: f.id, text: f.text, need: f.need, topic: f.topic, date: f.date, source: f.source })),
    company_facts: sheet.company.map((f) => ({ id: f.id, value: f.value })),
    phrases,
    subjects,
    ...(context.voice && { voice: { samples: context.voice.samples, do: context.voice.do, dont: context.voice.dont } }),
    ...(problems && { problems: problems.map((p) => ({ code: p.code, at: p.at, message: p.message })) }),
  });
}

const UNUSABLE: RuleProblem = { code: "STRUCTURE", at: "draft", message: "The answer did not fit the structure: at most 5 sentences of your own, 120 words, and a subject of at most 60 characters." };

/** Which draft the calls are for: a lead's own email (H3) or an engine run's step and visit, as its checks are keyed. */
export type DraftKey = Extract<CheckKey, { kind: "draft" }>;
type Call = { id: number; attempt: number; outcome: string | null; check_id: number | null };
export type WrittenDraft = { checkId: number; subject: string | null; body: string | null; rules: string[] };

const keyArgs = (leadId: number, key: DraftKey) => ({
  p_lead_id: leadId,
  p_step: ("step" in key ? key.step : null) as number,
  p_enrollment_id: ("enrollmentId" in key ? key.enrollmentId : null) as number,
  p_node_id: ("nodeId" in key ? key.nodeId : null) as string,
  p_visit_no: ("visitNo" in key ? key.visitNo : null) as number,
});
async function callsOf(db: ScopedDb, leadId: number, key: DraftKey): Promise<Call[]> {
  const { data, error } = await db.rpc("outreach_draft_calls", keyArgs(leadId, key));
  if (error) throw new DbError("read the draft's calls", error.code);
  return (data ?? []) as Call[];
}
async function settle(db: ScopedDb, callId: number, outcome: string, checkId: number | null) {
  const { error } = await db.rpc("outreach_draft_call_settle", { p_call_id: callId, p_outcome: outcome, p_check_id: checkId as number });
  if (error) throw new DbError("record the draft's call", error.code);
}
// The key's newest revision (superseded by none): the draft as it stands, a person's edit included.
async function newestOf(db: ScopedDb, leadId: number, key: DraftKey): Promise<WrittenDraft | null> {
  const query = db.select("outreach_checks", "id, subject, body, rules_problems").eq("lead_id", leadId).eq("kind", "draft").is("superseded_by", null);
  const keyed = "step" in key ? query.eq("step", key.step) : query.eq("enrollment_id", key.enrollmentId).eq("node_id", key.nodeId).eq("visit_no", key.visitNo);
  const [row] = rows<{ id: number; subject: string | null; body: string | null; rules_problems: Json }>(await keyed.order("revision", { ascending: false }).limit(1), "read the draft");
  return row ? { checkId: row.id, subject: row.subject, body: row.body, rules: (row.rules_problems as { code: string }[]).map((r) => r.code) } : null;
}
// What the next attempt is told: attempt 1's Rules-check problems (from its saved check), or that its answer did not fit the structure.
async function problemsAfter(db: ScopedDb, call: Call | undefined): Promise<RuleProblem[] | null> {
  if (call?.check_id) {
    const [row] = rows<{ rules_problems: Json }>(await db.select("outreach_checks", "rules_problems").eq("id", call.check_id), "read the refused draft");
    const problems = (row?.rules_problems ?? []) as RuleProblem[];
    return problems.length ? problems : null;
  }
  return call?.outcome === "AI_BAD_OUTPUT" ? [UNUSABLE] : null;
}

/**
 * Writes and checks one draft in at most 2 model calls in all (EN428 C11, Ruling EN450): across runs, ticks and retries, each call is taken
 * (the take below) before it is made and settled with its outcome and the revision its answer was saved as. A usable answer is
 * saved at once as the key's next revision, so a paid answer is never thrown away. A second call comes only after a Rules-check refusal or
 * an answer outside the structure, told why; within one run only while `canRetry` allows (else OUTREACH_NO_TIME, and the next run resumes
 * at attempt 2). A failed call that may succeed later (AiError.retryable) goes up for the caller's retry rules, and counts. Once the draft's
 * calls are made it answers its newest revision (a refused one is for a person, H5), or OUTREACH_NO_DRAFT when no answer was usable.
 * `beforeFirstCall` (the plan's written reply) runs once, before attempt 1. Every call's cost goes to `spend`; logs keep codes and ids only.
 * Task R6b-3: each answer the Rules check passes gets the Fact check before it is saved, ending by `factDeadline` (epoch ms) when given.
 */
export async function writeOutreachDraft(p: DraftContext & {
  db: ScopedDb;
  leadId: number;
  key: DraftKey;
  step: OutreachStep;
  guardrails: string[];
  client?: Anthropic;
  spend: (usage: Usage) => Promise<void>;
  canRetry?: () => boolean;
  beforeFirstCall?: () => Promise<boolean>;
  factDeadline?: number;
  log?: Log;
  ids?: Record<string, number | string>;
}): Promise<WrittenDraft & { calls: number }> {
  const log = p.log ?? console;
  const fact: FactCheck = (sheet, r) => factCheck(sheet, r, { run: aiRun(p.db, "fact_check"), client: p.client, spend: p.spend, deadline: p.factDeadline, log });
  for (let made = 0; ; ) {
    const calls = await callsOf(p.db, p.leadId, p.key);
    const last = calls.at(-1);
    if (last?.outcome === "passed" || calls.length >= MAX_ATTEMPTS) {
      const newest = await newestOf(p.db, p.leadId, p.key);
      if (!newest) throw new OutreachDraftError("OUTREACH_NO_DRAFT");
      return { ...newest, calls: made };
    }
    const attempt = calls.length + 1;
    if (made > 0 && p.canRetry && !p.canRetry()) throw new OutreachDraftError("OUTREACH_NO_TIME");
    if (attempt === 1 && p.beforeFirstCall && !(await p.beforeFirstCall())) throw new OutreachDraftError("AI_REPLIES_USED_UP");
    const problems = await problemsAfter(p.db, last);
    const taken = await p.db.rpc("outreach_draft_call_take", { ...keyArgs(p.leadId, p.key), p_attempt: attempt });
    if (taken.error || taken.data === null) throw new DbError("take the draft's call", taken.error?.code);
    const callId = taken.data as number;
    made++;
    try {
      // funding: false: prospecting runs only in Trifecta's own ai-agency account (OB001)
      const out = await runAiStructured({ kind: "outreach_draft", system: systemFor(p.step, p.guardrails), input: inputFor(p, p.step, problems), schema: draftStructureSchema, funding: false, client: p.client, run: aiRun(p.db, "outreach_draft") });
      await p.spend(out);
      const result = await runChecks({ structure: out.output, sheet: p.sheet, ctx: p.ctx, render: p.render, fact });
      const checkId = await saveCheck(p.db, { leadId: p.leadId, key: p.key, result });
      await settle(p.db, callId, result.rules.length === 0 ? "passed" : "refused", checkId);
      log.info("outreach: a draft was written and checked", { attempt, model: out.model, inputTokens: out.tokens.input, outputTokens: out.tokens.output, rules: result.rules.map((r) => r.code), fact: result.fact, ...p.ids });
    } catch (failure) {
      if (!(failure instanceof AiError)) throw failure; // the call stays taken, unsettled: it counts
      if (failure.usage) await p.spend(failure.usage);
      await settle(p.db, callId, failure.code, null);
      log.info("outreach: a draft attempt failed", { attempt, code: failure.code, ...p.ids });
      // an unusable answer is retried at once; any other failure on attempt 1 goes up (a retryable one resumes at attempt 2 later), and
      // on attempt 2 the draft is done: its newest revision, if any, goes to a person
      if (failure.code !== "AI_BAD_OUTPUT" && attempt === 1) throw failure;
    }
  }
}

// ---------------------------------------------------------------- H3: a lead's email, outside the engine

async function aiFacts(db: ScopedDb): Promise<AiFacts | null> {
  const { data, error } = await db.rpc("ai_step_facts", {});
  if (error) throw new DbError("read the AI add-on", error.code);
  return data as AiFacts | null;
}
const spendOn = (db: ScopedDb) => async (usage: Usage) => {
  const { error } = await db.rpc("ai_usage_add", { p_model: usage.model, p_cost: usage.costMicrocents });
  if (error) throw new DbError("count the AI use", error.code);
};
/** Takes one of the plan's written replies for a draft (EN217), when the plan counts them; false at the limit. */
async function takeReply(db: ScopedDb, facts: AiFacts): Promise<boolean> {
  if (!facts.plan_counts) return true;
  const taken = await db.rpc("usage_take", { p_metric: "ai_messages", p_qty: 1, p_always: false });
  if (taken.error) throw new DbError("count the written replies", taken.error.code);
  return taken.data !== "limit";
}

/**
 * H3 (EN428 C3): drafts and checks a lead's email for `step` and keeps it as the next revision of (lead, step); R6a-7 wires the daily
 * pipeline's step 10 to it for each finished lead's first email. At most 2 model calls for the draft in all (EN450): asked again once they
 * are made, it answers the newest revision and calls nothing. Fails closed: no key (AI_NOT_CONFIGURED), no AI for the account, the cap,
 * no written replies left, no usable answer, a refusal. Through scopedDb for Trifecta's own account (the checks' save refuses others, OB001).
 * Fix round 1 (EN452 I2): in a demo agency it writes the demo draft (demoStructure) and its Fact check answers without the model, as the
 * engine's demo step does: no writer call, no checker call, no call taken, no written reply, and no key needed.
 */
export async function draftOutreachForLead(
  db: ScopedDb,
  leadId: number,
  step: OutreachStep,
  opts: { client?: Anthropic; log?: Log; now?: Date } = {},
): Promise<{ checkId: number }> {
  const demo = await isDemo(db, leadId);
  if (!demo && !aiConfigured(opts.client)) throw new AiError("AI_NOT_CONFIGURED");
  const facts = await aiFacts(db);
  const blocked = aiBlocked(false, facts, "outreach");
  if (blocked) throw new OutreachDraftError(blocked);
  const context = await outreachContext(db, leadId, step, { now: opts.now });
  if (demo) {
    const result = await runChecks({ structure: demoStructure(context), ...context, fact: demoFactCheck });
    return { checkId: await saveCheck(db, { leadId, key: { kind: "draft", step }, result }) };
  }
  const { checkId } = await writeOutreachDraft({
    ...context, db, leadId, key: { kind: "draft", step }, step, guardrails: facts!.never, client: opts.client, spend: spendOn(db),
    beforeFirstCall: () => takeReply(db, facts!), log: opts.log, ids: { leadId },
  });
  return { checkId };
}

// Whether the lead's account belongs to a demo agency (agencies.is_demo, which no API role can write), read through the lead's own row.
async function isDemo(db: ScopedDb, leadId: number): Promise<boolean> {
  const [row] = rows<{ clients: { agencies: { is_demo: boolean } | null } | null }>(
    await db.select("outbound_leads", "clients!outbound_leads_client_id_fkey(agencies!clients_agency_id_fkey(is_demo))").eq("id", leadId),
    "read the account",
  );
  if (!row) throw new DbError("read the lead", "P0002");
  return row.clients?.agencies?.is_demo === true;
}

/**
 * Review M4: a demo agency's prospecting draft, written without the model (a demo never spends on Trifecta's key, as runAi's demo text):
 * the greeting, the introduction and the close this lead can take, under the site subject. It is checked like any draft.
 */
export function demoStructure(context: DraftContext): { subject: unknown; sentences: unknown[] } {
  const filled = (text: string) => withSlots(text, context);
  const pick = (id: PhraseId) => {
    if (id === "intro" && !context.render.sender) return [];
    const slots = filled(PHRASES[id].text);
    return slots ? [{ phrase: id, slots: slots.slots }] : [];
  };
  const subject = filled(SUBJECTS.subject_site.text);
  return { subject: subject ? { phrase: "subject_site", slots: subject.slots } : { text: "A note", facts: [] }, sentences: [...pick("greet_team"), ...pick("intro"), ...pick("close_reply")] };
}

// ---------------------------------------------------------------- the engine's outreach steps

/** The lead an outreach run is for: its contact's lead in the prospecting run whose workflow this is. */
export async function leadOfRun(db: ScopedDb, workflowId: number, contactId: number): Promise<number | null> {
  const runIds = rows<{ id: number }>(await db.select("outbound_runs", "id").eq("workflow_id", workflowId), "read the prospecting run").map((r) => r.id);
  if (!runIds.length) return null;
  const leads = rows<{ id: number }>(
    await db.select("outbound_leads", "id").eq("contact_id", contactId).in("run_id", runIds).order("id", { ascending: false }).limit(1),
    "read the lead",
  );
  return leads[0]?.id ?? null;
}

/** Step 1 (EN428 C3): the lead's first email as a person approved it with the lead (its newest revision, both checks passed), or null. */
export async function approvedFirstEmail(db: ScopedDb, leadId: number): Promise<{ checkId: number; subject: string; body: string } | null> {
  const [check] = rows<{ id: number; subject: string | null; body: string | null }>(
    await db.select("outreach_checks", "id, subject, body").eq("lead_id", leadId).eq("kind", "draft").eq("step", 1).eq("passed", true).not("approved_at", "is", null)
      .order("revision", { ascending: false }).limit(1),
    "read the approved first email",
  );
  return check && check.subject !== null && check.body !== null ? { checkId: check.id, subject: check.subject, body: check.body } : null;
}

// ---------------------------------------------------------------- Task R6d-2: an answer to a prospect's reply

/** What an answer to a reply is written and checked with, its lead, and the subject of the email the reply answered. */
// notNow (fix round 2, EN482 R1): it answers a "not now" reply on the day it gave
export type AnswerDraft = { leadId: number; companyId: number | null; subject: DraftStructure["subject"]; context: DraftContext; notNow: boolean };
type ReplyRow = {
  id: number; contact_id: number; mailbox_id: number | null; body: string | null; created_at: string; direction: string; reply_label: string | null; answered_id: number | null;
};

/**
 * The answer to reply `messageId` (the poll's draft and a person's edit share it): its lead's sheet and the renderer's context as a
 * follow-up's, from the mailbox that received the reply (its person signs it and its footer), the subject of the email the reply answered
 * (its own fact-bound line, else its words), shown as "Re:", and the reply's words for the Rules check (EN428 C31).
 */
export async function answerDraftContext(db: ScopedDb, messageId: number, now = new Date()): Promise<AnswerDraft> {
  const [reply] = rows<ReplyRow>(await db.select("messages", "id, contact_id, mailbox_id, body, created_at, direction, reply_label, answered_id").eq("id", messageId), "read the reply");
  if (!reply || reply.direction !== "in" || reply.mailbox_id === null) throw new DbError("read the reply", "P0002");
  const [lead] = rows<{ id: number; company_id: number | null }>(
    await db.select("outbound_leads", "id, company_id, outbound_runs!inner(kind)").eq("contact_id", reply.contact_id).eq("outbound_runs.kind", "prospecting")
      .order("id", { ascending: false }).limit(1),
    "read the lead",
  );
  if (!lead) throw new DbError("read the lead", "P0002");
  const [base, boxes, sends, read] = await Promise.all([
    outreachContext(db, lead.id, 2, { now }),
    db.select("sender_mailboxes", "person_id, first_name, last_name").eq("id", reply.mailbox_id),
    // Task R6f-1 (carry C247): the email the reply answered (kept with it: the one in its own thread), else, for a reply kept before, the newest before it
    reply.answered_id !== null ? db.select("messages", "subject, check_id").eq("id", reply.answered_id)
      : db.select("messages", "subject, check_id").eq("contact_id", reply.contact_id).eq("mailbox_id", reply.mailbox_id).eq("purpose", "outreach").eq("direction", "out")
        .lte("created_at", reply.created_at).order("created_at", { ascending: false }).limit(1),
    siteReadEver(db, lead.id), // fix round 2 (EN482 R1): the footer's day, whatever its age
  ]);
  const box = rows<{ person_id: string | null; first_name: string; last_name: string }>(boxes, "read the mailbox")[0];
  const send = rows<{ subject: string | null; check_id: number | null }>(sends, "read the email it answers")[0];
  const [carried] = send?.check_id
    ? rows<{ structure: Json; subject: string | null }>(await db.select("outreach_checks", "structure, subject").eq("id", send.check_id), "read the email's check")
    : [];
  // the subject as the email it answers had it (its library line with its slots, or its fact-bound line), else its words as a line
  const stored = draftStructureSchema.shape.subject.safeParse((carried?.structure as { subject?: unknown } | undefined)?.subject);
  const words = (carried?.subject ?? send?.subject ?? "").replace(/^\s*(?:(?:re|fwd?)\s*:\s*)+/i, "").trim().slice(0, MAX_SUBJECT);
  const subject = stored.success ? stored.data : { text: words || "Your reply", facts: [] };
  return {
    leadId: lead.id,
    companyId: lead.company_id,
    subject,
    notNow: reply.reply_label === "not_now",
    context: {
      ...base,
      ctx: { kind: "answer", step: 2, earlierStepSent: true, conversationOnRecord: true, names: [], replyText: reply.body },
      render: {
        ...base.render,
        sender: box?.person_id ? { personId: box.person_id, firstName: box.first_name, name: `${box.first_name} ${box.last_name}` } : base.render.sender,
        replying: true,
        siteReadOn: read,
      },
    },
  };
}

// ---------------------------------------------------------------- H5: a person's edit

type DraftKeyRow = {
  lead_id: number; step: number | null; enrollment_id: number | null; node_id: string | null; visit_no: number | null; sender_id: string | null; previous_message_id: number | null;
  kind?: "draft" | "answer"; reply_message_id?: number | null;
};
/**
 * The draft a person opens or edits (H5 and R6b-4's editor): their own session asks outreach_draft_revise (membership, aal2, Trifecta's own
 * account, the newest revision of a draft not yet approved), then the context is read with the check's own step, sender and earlier email.
 * Task R6d-2: an answer (until it went) is read with its reply's context (answerDraftContext), keyed by the reply.
 */
export async function draftForPerson(
  people: SupabaseClient<Database>,
  db: ScopedDb,
  input: { clientId: number; checkId: number; structure: unknown },
): Promise<{ leadId: number; step: OutreachStep; key: CheckKey; context: DraftContext }> {
  const { data, error } = await people.rpc("outreach_draft_revise", { p_client_id: input.clientId, p_check_id: input.checkId, p_structure: input.structure as Json });
  if (error || !data) throw new DbError("open the draft", error?.code);
  const key = data as DraftKeyRow;
  if (key.kind === "answer" && typeof key.reply_message_id === "number") {
    const answer = await answerDraftContext(db, key.reply_message_id);
    return { leadId: key.lead_id, step: 2, key: { kind: "answer", replyMessageId: key.reply_message_id }, context: answer.context };
  }
  const step = (key.step ?? (await engineStep(db, key.enrollment_id!, key.node_id!))) as OutreachStep;
  const context = await outreachContext(db, key.lead_id, step, { senderId: key.sender_id, previousMessageId: key.previous_message_id });
  const checkKey: CheckKey = key.enrollment_id === null ? { kind: "draft", step } : { kind: "draft", enrollmentId: key.enrollment_id, nodeId: key.node_id!, visitNo: key.visit_no! };
  return { leadId: key.lead_id, step, key: checkKey, context };
}

// Each line's bound facts, in order (the subject first; null for a library line), from a stored structure or a rendered draft (C215)
const storedBindings = (structure: Json): (string[] | null)[] => {
  const s = (structure ?? {}) as { subject?: { facts?: string[] }; sentences?: { facts?: string[] }[] };
  return [s.subject?.facts ?? null, ...(s.sentences ?? []).map((x) => x.facts ?? null)];
};
const renderedBindings = (r: RenderedDraft): (string[] | null)[] => [r.subjectFacts, ...r.sentences.map((x) => x.facts)];

/**
 * H5 (EN428 C5): a person's edit of a draft (R6b-4's structured editor), checked here with the context of the check it revises and saved
 * through the service role as the key's next revision, superseding it. Answers the new check and the Rules check's problems; an edit
 * outside the structure is refused (STRUCTURE) and stores nothing. Task R6b-3: the Fact check runs on save (spec "the model check on Save")
 * when the Rules check passes, so saving again checks again ("Check again"). Task R6b-4: a save whose Fact check would read exactly what the
 * revision it replaces was checked on keeps that answer with no new call (C215; fix round 1, EN467 B7: the input hash; a check that could
 * not run runs again). The new revision records who edited it, so To review holds it (Screen decision 2), only when its words or its
 * bound facts changed; Check again on the same words keeps the earlier revision's editor (fix round 1, B9), written in the one save.
 */
export async function reviseOutreachDraft(
  people: SupabaseClient<Database>,
  db: ScopedDb,
  input: { clientId: number; checkId: number; structure: unknown; editedBy?: string | null },
): Promise<{ checkId: number; rules: RuleProblem[] }> {
  const { leadId, key, context } = await draftForPerson(people, db, input);
  const [before] = rows<{ content_sha256: string; structure: Json; fact_result: string | null; fact_reasons: Json; fact_input_sha256: string | null; edited_by: string | null }>(
    await db.select("outreach_checks", "content_sha256, structure, fact_result, fact_reasons, fact_input_sha256, edited_by").eq("id", input.checkId),
    "read the draft",
  );
  const check = await saveFactCheck(people, db, input.clientId);
  const fact: FactCheck = async (sheet, r) =>
    (before && reusableFact({ inputSha: before.fact_input_sha256, fact: before.fact_result, reasons: before.fact_reasons as string[] }, factInputSha256(sheet, r)))
    ?? check(sheet, r);
  const result = await runChecks({ structure: input.structure, ...context, fact });
  if (!result.structure || !result.rendered) throw new OutreachDraftError("STRUCTURE");
  const changed = !before || contentSha256(result.rendered) !== before.content_sha256
    || JSON.stringify(renderedBindings(result.rendered)) !== JSON.stringify(storedBindings(before.structure));
  const editedBy = changed ? (input.editedBy ?? null) : before.edited_by;
  return { checkId: await saveCheck(db, { leadId, key, result, editedBy }), rules: result.rules };
}

// Task R6b-3: the Fact check of a person's save. A demo agency's calls no model (demoFactCheck, as runAi's demo text). With no AI for the
// account, its healthcare flag or the dollar cap reached (ai_step_facts), it is unavailable and calls nothing (fail closed); with no key
// factCheck itself calls nothing. Else on Trifecta's key, its cost added to the month (ai_usage_add).
export async function saveFactCheck(people: SupabaseClient<Database>, db: ScopedDb, clientId: number): Promise<FactCheck> {
  const { data, error } = await people.from("clients").select("agencies!clients_agency_id_fkey(is_demo)").eq("id", clientId).maybeSingle();
  if (error) throw new DbError("read the account", error.code);
  const agency = (data as { agencies: { is_demo: boolean } | { is_demo: boolean }[] | null } | null)?.agencies;
  if ((Array.isArray(agency) ? agency[0] : agency)?.is_demo === true) return demoFactCheck;
  if (aiBlocked(false, await aiFacts(db), "outreach")) return async () => ({ result: "unavailable", reasons: [FACT_UNAVAILABLE] });
  return (sheet, r) => factCheck(sheet, r, { run: aiRun(db, "fact_check"), spend: spendOn(db) });
}

// Task R6d-2: the Fact check of a draft no person saved (the poll's drafted answer), as draftOutreachForLead's: a demo agency's calls no
// model; no AI for the account (or its cap) is unavailable and calls nothing; else on Trifecta's key (no key: factCheck calls nothing).
export async function serviceFactCheck(db: ScopedDb, leadId: number, client?: Anthropic): Promise<FactCheck> {
  if (await isDemo(db, leadId)) return demoFactCheck;
  if (aiBlocked(false, await aiFacts(db), "outreach")) return async () => ({ result: "unavailable", reasons: [FACT_UNAVAILABLE] });
  return (sheet, r) => factCheck(sheet, r, { run: aiRun(db, "fact_check"), spend: spendOn(db), ...(client && { client }) });
}

// An engine draft's step: its ai_draft node's, in the run's version.
async function engineStep(db: ScopedDb, enrollmentId: number, nodeId: string): Promise<number> {
  const [run] = rows<{ version_id: number }>(await db.select("enrollments", "version_id").eq("id", enrollmentId), "read the run");
  const [version] = run ? rows<{ definition: Json }>(await db.select("workflow_versions", "definition").eq("id", run.version_id), "read the workflow") : [];
  const parsed = version ? parseDefinition(version.definition, "draft") : null;
  const node = parsed?.ok ? findNode(parsed.def, nodeId) : undefined;
  const step = node?.type === "action" ? (node.params as { step?: unknown }).step : undefined;
  if (step !== 1 && step !== 2 && step !== 3) throw new OutreachDraftError("OUTREACH_STEP_GONE");
  return step;
}
