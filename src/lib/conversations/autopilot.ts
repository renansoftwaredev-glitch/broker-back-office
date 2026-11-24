// Task R4c-2 (EN339, EN354): Auto-pilot and auto-suggest, run by the engine's tick after its main loop (beside Send later's drain). An
// inbound text never calls the AI inline: handleInboundSms queues its conversation (ai_reply_queue_add), and after the settle time
// (SETTLE_SECONDS [A]) ai_reply_claim takes it across clients with a 2-minute lease (dropping one whose contact stopped texts or has Do not
// disturb, so no AI is spent on it). Each conversation, once per burst (the texts since the business's last message):
//  * never for a deleted, funding or credit-repair, healthcare, demo or no-AI client, or with no key; Ruling EN970 (F2-P): a funding client of
//    Trifecta's own agency is answered, from input with what funding never sends to the model taken out (runAiStep `funding`), and its text
//    meets the gate as a person's own does (consent, STOP, quiet hours, the offer check);
//  * Auto-pilot (the switch on; not paused there): a burst 12 hours old [A] is handed over ("late"); one while the business is closed
//    (closed days counted) or in the contact's quiet hours waits for both to allow (Ruling EN358: ai_reply_done keeps it queued, never past
//    12 hours, and a team member's reply since means it is not answered). Then it hands over
//    before any AI call when the contact asks for a person, money or funding comes up, the day's AUTO_PER_DAY are used or the month's AI is;
//    else runAiStep "autopilot" on the R4c-1 masked inputs plus business.hours, counted like Suggest reply (usage_take, then
//    ai_usage_add); a reply that passes every check (and names no day or time the thread lacks) goes through the one-off send and every
//    gate (message_begin: consent, quiet hours, DND, opt-out, caps; the request id is the burst's, so a retried claim never sends twice),
//    marked ai_assist 'auto' with what it used (the input keys and the thread's message ids, never the prompt); anything else hands over.
//  * Task R6d-1: a contact who is a prospecting lead (a prospecting run found them; never a win-back contact) is always handed over, before any
//    AI call; fix round 1 (EN468 Q5): Auto-suggest calls no model for one either.
//  * Auto-suggest (the switch on, and Auto-pilot not answering): one "reply" suggestion for the composer, stored with its nonce; nothing sent.
//  * Task RXc-2 (spec rx-receptionist-spec.md §8.6): a handover for "unsure" also notes the burst's texts as a knowledge gap (masked, by the
//    receptionist's one gap writer), after the handover and beside it: a note that fails is logged and changes nothing Auto-pilot does or sends.
//  * Task RXc-4 (spec §8.6): its model call also reads the receptionist's knowledge (loadKnowledge: the facts read live, never a price, the
//    entries that are on, checked again, within the budget), as data inside the input tags (runAiStep's "business.knowledge"). Fix round 1
//    (Ruling EN584): money and offer terms hand over as a topic (touchesTopic), each reply passes the receptionist's word checks too, and a
//    reply replyProblem refuses notes no gap.
//  * Task AIO-1 Part B (B2): the client's confirmed standing rules (src/lib/ai/rules.ts) are read first by Auto-pilot, auto-suggest and the
//    second check. B5: after every code check passes, the second check (judge.ts, its own door under the Auto-pilot job) judges the reply;
//    only a confident pass is sent. Anything else, and a check that could not run, sends nothing: the reply waits as the conversation's
//    suggestion with why it was held, and the conversation is handed over ("doubt"). AI or Auto-pilot turned off meanwhile: nothing at all.
// Logs are codes and ids only.
import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { aiOffCode } from "@/lib/ai/activity-words";
import { aiRun } from "@/lib/ai/run";
import { loadRules } from "@/lib/ai/rules";
import { AiError, type AiFacts, aiBlocked, aiConfigured, runAiStep } from "@/lib/ai/step";
import { aiOff } from "@/lib/automation/content";
import { DbError } from "@/lib/automation/errors";
import { isOwnAgencyClient } from "@/lib/clients/own-agency";
import { claimProblems } from "@/lib/funding/claims";
import { readRecipient, sendOneOff } from "@/lib/automation/one-off";
import type { Providers } from "@/lib/automation/run";
import type { Database } from "@/lib/database.types";
import { wordProblem } from "@/lib/receptionist/checks";
import { noteGap } from "@/lib/receptionist/gaps";
import { loadKnowledge } from "@/lib/receptionist/knowledge";
import { type ScopedDb, scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { beforeCall, HANDOVER_WORDS, type HandoverReason, pauseOf, replyProblem, touchesTopic } from "./autopilot-rules";
import { hoursInput, hoursState } from "./hours";
import { heldReason, judgeReply, type TextsAllowed } from "./judge";
import { replyInput, THREAD_MESSAGES, threadIds } from "./suggest";

// the one-off send's answers when the text service (not a sending rule) did not take the text
const UNSENT = new Set(["SEND_FAILED", "CONNECTION_INVALID", "TEXT_TOO_LONG", "ALREADY_FAILED"]);

export const AI_REPLY_BATCH = 5; // [A] conversations claimed per tick
// [A] the time one is given: a tick claims no more than its time left allows. ponytail: a reply started just before the deadline may run
// AI_TIMEOUT_MS (20 s) and its send past it, inside the route's 60 s; a per-call deadline if replies get slow
const AI_REPLY_MS = 3_000;
// fix round 1 (correctness L1): the most of a first name a handover's task title holds ("Reply to " + this + ": " + the longest words, 120)
const NAME_MAX = 40;

/** Task R4c-2: the send's request id for the burst ending at the newest text: a retried claim finds the message already made and never sends twice. */
export function autoRequestId(clientId: number, newestTextId: number): string {
  const hex = createHash("sha256").update(`auto-reply:${clientId}:${newestTextId}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

type Claimed = { conversation_id: number; client_id: number; contact_id: number; locked_until: string; quiet_until: string | null; late: boolean };
type Message = { id: number; direction: string; channel: string; status: string; body: string | null; client_number: string | null; ai_assist: string | null };
// `wait`: Auto-pilot waits for business hours and the end of the contact's quiet hours (EN358), queued again until then
type Outcome = "sent" | "handover" | "suggested" | "skipped" | { wait: string };

export async function drainAiReplies(admin: SupabaseClient<Database>, { providers, deadline, log }: { providers: Providers; deadline: number; log: Pick<Console, "error"> }): Promise<number> {
  const limit = Math.min(AI_REPLY_BATCH, Math.floor((deadline - Date.now()) / AI_REPLY_MS));
  if (limit < 1) return 0;
  const { data, error } = await admin.rpc("ai_reply_claim", { p_limit: limit });
  if (error) {
    log.error("engine: AI replies could not be claimed", { code: `DB_${error.code}` });
    return 0;
  }
  let sent = 0;
  for (const row of (data ?? []) as Claimed[]) {
    if (Date.now() >= deadline) break; // the rest wait for their lease to run out
    const ids = { clientId: row.client_id, conversationId: row.conversation_id };
    const db = scopedDb(admin, row.client_id);
    try {
      const outcome = await answer(admin, db, row, providers, log);
      if (outcome === "sent") sent++;
      const wait = typeof outcome === "object" ? outcome.wait : null;
      const done = await db.rpc("ai_reply_done", { p_conversation_id: row.conversation_id, p_lock: row.locked_until, p_wait_until: wait as string });
      if (done.error) log.error("engine: an AI reply could not be let go", { code: `DB_${done.error.code}`, ...ids });
    } catch (failure) {
      log.error("engine: an AI reply stopped", { code: failureCode(failure), ...ids }); // its lease runs out; the next claim tries again
    }
  }
  return sent;
}

const must = <T>(result: { data: T; error: { code?: string } | null }, what: string): T => {
  if (result.error) throw new DbError(what, result.error.code);
  return result.data;
};

// AIO-1 B5: whether the contact may be texted, as the second check is told: Do not disturb for texts, or the newest texts consent revoked
async function textsAllowed(db: ScopedDb, contactId: number): Promise<TextsAllowed> {
  const [dnd, consent] = await Promise.all([
    db.select("contact_dnd", "channel").eq("contact_id", contactId).eq("channel", "sms").limit(1),
    db.select("consents", "status").eq("contact_id", contactId).eq("channel", "sms").eq("purpose", "transactional").order("captured_at", { ascending: false }).order("id", { ascending: false }).limit(1),
  ]);
  if ((must(dnd, "read Do not disturb") as unknown[]).length > 0) return "do_not_disturb";
  return (must(consent, "read the consent") as { status: string }[])[0]?.status === "revoked" ? "stopped" : "allowed";
}

async function answer(admin: SupabaseClient<Database>, db: ScopedDb, row: Claimed, providers: Providers, log: Pick<Console, "error">): Promise<Outcome> {
  // the conversation's own client by its id (clients has no client_id for scopedDb to filter on)
  const client = must(await admin.from("clients").select("name, timezone, pack_key, deleted_at, agencies!clients_agency_id_fkey(is_demo)").eq("id", row.client_id).single(), "read the client")!;
  if (client.deleted_at || client.agencies?.is_demo === true) return "skipped";
  // Ruling EN970 (F2-P): a status-only client never, but a funding client of Trifecta's own agency (its texts then pass the gate's offer check)
  if (aiOff(client.pack_key, client.pack_key === "funding" && (await isOwnAgencyClient(db)))) return "skipped";
  const funding = client.pack_key === "funding";
  const switches = must(await db.select("client_ai_replies", "auto_pilot, auto_suggest").maybeSingle(), "read the switches") as { auto_pilot: boolean; auto_suggest: boolean } | null;
  if (!switches?.auto_pilot && !switches?.auto_suggest) return "skipped";
  const facts = must(await db.rpc("ai_step_facts", {}), "read the AI add-on") as AiFacts | null;
  const blocked = aiBlocked(false, facts, "autopilot");
  // AIO-1 B3: AI turned off for the client: nothing is written, sent or handed over (the doors refuse it too)
  if (blocked === "AI_OFF" || blocked === "AI_ADDON_NEEDED" || blocked === "AI_HEALTHCARE_EXCLUDED" || !aiConfigured(providers.ai)) return "skipped";
  // AIO-1 fix round 1, item 12: Auto-pilot's job is its own switch (above); the auto-suggestion is the Suggested replies job's
  const suggestOff = facts?.jobs_off?.includes("suggest") === true;
  if (!switches.auto_pilot && suggestOff) return "skipped";

  const contactId = row.contact_id;
  const now = new Date();
  const [conversation, messages, contact, deal, hours, closed, staff, autos] = await Promise.all([
    db.select("conversations", "ai_pause, ai_paused_at").eq("id", row.conversation_id).single(),
    db
      .select("messages", "id, direction, channel, status, body, client_number, ai_assist")
      .eq("contact_id", contactId)
      .not("status", "in", "(failed,blocked,undelivered)")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(THREAD_MESSAGES),
    db.select("contacts", "first_name").eq("id", contactId).maybeSingle(),
    db.select("opportunities", "pipeline_stages(name)").eq("contact_id", contactId).eq("status", "open").order("updated_at", { ascending: false }).limit(1),
    db.select("client_business_hours", "weekday, opens, closes"),
    db.select("client_closed_days", "starts_on, ends_on, repeats_yearly"),
    // a team member's newest message (a workflow's and Auto-pilot's have no sender)
    db.select("messages", "created_at").eq("contact_id", contactId).eq("direction", "out").not("sent_by", "is", null).order("created_at", { ascending: false }).limit(1),
    db.select("messages", "id").eq("contact_id", contactId).eq("ai_assist", "auto").gte("created_at", new Date(now.getTime() - 86_400_000).toISOString()),
  ]);
  for (const read of [conversation, messages, contact, deal, hours, closed, staff, autos]) if (read.error) throw new DbError("read the conversation", read.error.code);
  const thread = (messages.data ?? []) as Message[];
  // the burst's newest text; nothing to do without one
  const newest = thread.find((m) => m.direction === "in");
  if (!newest || newest.channel !== "sms") return "skipped";
  // answered after it (a team member, a workflow, Auto-pilot) means nothing to do, except review m2c: an Auto-pilot reply written for an
  // earlier text (none was sent for this one) means it came in while Auto-pilot was answering; it is handed over below, never dropped
  const crossed =
    thread[0] !== newest &&
    thread[0]!.ai_assist === "auto" &&
    (must(await db.select("messages", "id").eq("request_id", autoRequestId(row.client_id, newest.id)).limit(1), "check the reply") as unknown[]).length === 0;
  if (thread[0] !== newest && !crossed) return "skipped";
  const lastOut = thread.findIndex((m) => m.direction !== "in");
  const inBurst = lastOut === -1 ? thread : thread.slice(0, lastOut);
  const burst = inBurst.map((m) => m.body ?? "");
  const firstName = (contact.data as { first_name: string | null } | null)?.first_name?.trim() || null;
  const hoursRows = hours.data ?? [];
  const lines = thread.map((m) => ({ id: m.id, direction: m.direction === "in" ? ("in" as const) : ("out" as const), body: m.body }));
  const input = replyInput({
    messages: lines,
    firstName,
    stage: (deal.data?.[0] as { pipeline_stages: { name: string } | null } | undefined)?.pipeline_stages?.name ?? null,
    business: client.name,
    hours: hoursInput({ hours: hoursRows, closed: closed.data ?? [], timeZone: client.timezone, now }),
    funding, // F2-P fix round 2 (re-review R1): each message stripped before the mask
  });
  // review m9: the deal's internal stage name never reaches an unattended reply (a suggestion, read by a person first, keeps it)
  const autoInput = { ...input };
  delete autoInput["stage.name"];
  // re-review r1-4: the business's own name ("Gemini Hair Studio") is not a tool word, as claims.ts drops a lender's name
  const ownName = client.name.trim() ? new RegExp(client.name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi") : null;
  const claims = (text: string) => claimProblems(ownName ? text.replace(ownName, " ") : text).length > 0;
  const spent = async (usage: { model: string; costMicrocents: number }) => must(await db.rpc("ai_usage_add", { p_model: usage.model, p_cost: usage.costMicrocents }), "count the AI use");
  // the plan's written reply, taken before the call and once per burst (a retry after Claude did not answer reuses it): false at the limit
  const take = async () =>
    !facts!.plan_counts ||
    must(await db.rpc("ai_reply_take", { p_conversation_id: row.conversation_id, p_lock: row.locked_until, p_key: newest.id }), "count the written replies") !== "limit";

  const pause = conversation.data as { ai_pause: string | null; ai_paused_at: string | null };
  const lastStaffAt = (staff.data?.[0] as { created_at: string } | undefined)?.created_at ?? null;
  const state = hoursState({ hours: hoursRows, closed: closed.data ?? [], timeZone: client.timezone, now });
  // Task R6d-1 fix round 1 (Ruling EN468 Q5): a prospecting lead (never a client account's win-back contact): Auto-pilot hands it over, and
  // Auto-suggest calls no model for it until R6d-2's answers (C227)
  const runIds = (must(await db.select("outbound_leads", "run_id").eq("contact_id", contactId), "check for an outreach lead") as { run_id: number }[]).map((l) => l.run_id);
  const prospect = runIds.length > 0
    && (must(await db.select("outbound_runs", "id").in("id", runIds).eq("kind", "prospecting").limit(1), "check the lead's run") as unknown[]).length > 0;
  if (switches.auto_pilot && pauseOf({ aiPause: pause.ai_pause, aiPausedAt: pause.ai_paused_at, lastStaffAt, now }) === null) {
    // Ruling EN584 (RXc-4 review I1): `gap` false for a failed check (replyProblem's refusal): handed over the same, never a gap
    const handover = async (reason: HandoverReason, gap = reason === "unsure"): Promise<Outcome> => {
      must(
        // fix round 1 (correctness L1): a long first name is cut, so the title stays inside its 200 characters and the handover never fails
        await db.rpc("ai_reply_handover", { p_conversation_id: row.conversation_id, p_reason: reason, p_title: `Reply to ${firstName?.slice(0, NAME_MAX).trimEnd() || "this contact"}: ${HANDOVER_WORDS[reason]}`, p_key: String(newest.id) }),
        "hand the conversation over",
      );
      // Task RXc-2: the question it could not answer, as a knowledge gap: the texts since the business last wrote, oldest first (fix round 1,
      // EN542 m2: texts only, an email in the burst left out; cut, the newest words are kept), linked to the newest text
      if (gap) {
        const texts = inBurst.filter((m) => m.channel === "sms").map((m) => m.body ?? "");
        const noted = await noteGap(db, texts.toReversed().join(" "), { source: "autopilot", messageId: newest.id });
        if (!noted.ok) log.error("engine: a question Auto-pilot could not answer was not noted", { code: noted.code, clientId: row.client_id, conversationId: row.conversation_id });
      }
      return "handover";
    };
    // Task R6d-1 (spec R6d): a prospect a run found is never answered by Auto-pilot: handed to a person before anything else
    if (prospect) return handover("outreach");
    if (row.late) return handover("late");
    if (crossed) return handover("crossed");
    if (!state.open || row.quiet_until) {
      // the later of the opening and the end of the quiet hours; with no opening ahead (no hours set), the queue's 12-hour limit
      const opens = state.open ? now.getTime() : state.opensAt ? Date.parse(state.opensAt) : now.getTime() + 12 * 3_600_000;
      return { wait: new Date(Math.max(opens, row.quiet_until ? Date.parse(row.quiet_until) : 0)).toISOString() };
    }
    const early = beforeCall({ burst, autoToday: (autos.data ?? []).length, business: client.name }); // fix round 2 (EN588 R1): its own name
    if (early) return handover(early);
    const requestId = autoRequestId(row.client_id, newest.id);
    if ((must(await db.select("messages", "id").eq("request_id", requestId).limit(1), "check the reply") as unknown[]).length > 0) return "skipped"; // a claim before this one answered
    if (blocked === "AI_CAP_REACHED" || !(await take())) return handover("used_up");
    // Task RXc-4: the receptionist's knowledge through its own loader (a failed read throws: the claim is tried again, never answered without it)
    const asked = { ...autoInput, "business.knowledge": await loadKnowledge(db, { business: client.name, timeZone: client.timezone, funding }) };
    const rules = await loadRules(db, client.name); // AIO-1 B2: read first; a failed read throws, as the knowledge's
    let out: Awaited<ReturnType<typeof runAiStep>>;
    try {
      out = await runAiStep({ kind: "autopilot", input: asked, guardrails: facts!.never, facts: facts!.jobs, rules, funding, timeZone: client.timezone, run: aiRun(db, "autopilot"), client: providers.ai });
    } catch (failure) {
      if (!(failure instanceof AiError) || failure.retryable) throw failure; // Claude did not answer: the lease runs out, tried again
      if (aiOffCode(failure.code)) return "skipped"; // AIO-1 B3, item 12: AI or Auto-pilot turned off since the facts were read; no handover
      if (failure.usage) await spent(failure.usage);
      return handover("checks");
    }
    await spent(out);
    if (out.handover) return handover(out.handover);
    // Ruling EN584: a money or offer term is a topic (touchesTopic holds moneyTerms, C1); a day or time the thread does not hold is unsure,
    // a failed check, so no gap (I1)
    const problem = replyProblem(out.output, input["thread.messages"] ?? "", input["business.hours"] ?? "", (text) => touchesTopic(text, client.name));
    if (problem) return handover(problem, false);
    // review I1: nothing AI-related reaches the customer, and no claim (the client-copy rules every client-facing string passes). Ruling EN584
    // (C1, spec §8.1): the receptionist's word checks (checks.ts), one set: a claim, a tool or AI word, a vendor or "bot" is a claim; an amount
    // in digits or words, a link, an email or a phone number breaks a rule
    const word = wordProblem(out.output, client.name, false, funding); // C600 fix 2b: a bare figure counts only on funding
    if (word) return handover(word === "amount" || word === "link" ? "checks" : "claim");
    // AIO-1 B5: the second check. Only a pass at 0.7 or more goes on; else nothing is sent, the reply waits for a person with why
    let held: string | null = null;
    try {
      const judged = await judgeReply({ reply: out.output, thread: input["thread.messages"] ?? "", texts: await textsAllowed(db, contactId), rules, funding, run: aiRun(db, "judge"), client: providers.ai });
      await spent(judged.usage);
      if (!judged.judged.send) held = heldReason(judged.judged);
    } catch (failure) {
      if (failure instanceof AiError && aiOffCode(failure.code)) return "skipped"; // AI or Auto-pilot turned off since: nothing sent, no handover
      if (failure instanceof AiError && failure.usage) await spent(failure.usage);
      log.error("engine: Auto-pilot's second check could not run", { code: failureCode(failure), clientId: row.client_id, conversationId: row.conversation_id });
      held = heldReason("failed"); // fail closed
    }
    if (held) {
      const stored = await db.rpc("ai_suggestion_store", { p_conversation_id: row.conversation_id, p_body: out.output, p_nonce: randomUUID(), p_held: held });
      if (stored.error?.code === "AI001" || stored.error?.code === "AI002") return "skipped"; // turned off meanwhile
      if (stored.error?.code !== "AR005") must(stored, "keep the held reply"); // C600 L4: one with an amount on our funding client is not kept
      // fix round 1 (correctness L1): then no reply waits above the message box, so the words say a rule stopped it, never that one waits
      return handover(stored.error?.code === "AR005" ? "checks" : "doubt", false);
    }
    const to = await readRecipient(admin, contactId);
    if (!to || to.clientId !== row.client_id) return "skipped";
    // AIO-1 fix round 1 (security L1): AI or Auto-pilot turned off while it was writing: message_begin refuses (AI001, AI002), nothing is sent
    const result = await sendOneOff(
      db,
      to,
      {
        channel: "sms",
        subject: "",
        body: out.output,
        requestId,
        userId: null, // the business's own send: no team member's reply, so it never pauses itself
        rendered: true, // the AI's words are final text: no placeholders are read
        sendAnyway: false, // a closed day holds it too
        ...(newest.client_number && { from: newest.client_number }), // from the number the contact texted
        aiAssist: "auto",
        replyTo: newest.id, // review I3: a team member's reply since stops it, under the send lock
        aiSources: { keys: Object.keys(asked), messages: threadIds(lines, funding) }, // review m1: the messages the AI read
      },
      { sms: providers.sms },
    ).catch((failure: unknown) => {
      if (failure instanceof DbError && (failure.code === "AI001" || failure.code === "AI002")) return null;
      throw failure;
    });
    if (result === null) return "skipped";
    if (result.ok) return "sent";
    // review m2a: a gate's refusal (consent, a cap, a zone) or a failed send: nothing went and nothing is retried, so a person is told; a
    // team member's reply since (STAFF_REPLIED, review I3) already answered it
    if (result.code === "STAFF_REPLIED") return "skipped";
    if (result.code === "LAST_TEXT") return handover("cap"); // Ruling EN363: the contact's last text of the day is a person's
    // re-review r1-3: a send that may have gone, or one the text service refused, says so; anything else is a sending rule
    if (result.code === "SEND_UNKNOWN") return handover("unknown");
    return handover(UNSENT.has(result.code) ? "unsent" : "blocked");
  }

  if (!switches.auto_suggest || suggestOff || prospect || blocked === "AI_CAP_REACHED" || !(await take())) return "skipped";
  let out: Awaited<ReturnType<typeof runAiStep>>;
  try {
    out = await runAiStep({ kind: "reply", channel: "sms", input, guardrails: facts!.never, facts: facts!.jobs, rules: await loadRules(db, client.name), funding, timeZone: client.timezone, run: aiRun(db, "suggest"), client: providers.ai });
  } catch (failure) {
    if (!(failure instanceof AiError) || failure.retryable) throw failure;
    if (failure.usage) await spent(failure.usage);
    return "skipped";
  }
  await spent(out);
  if (claims(out.output)) return "skipped"; // review I1: such a suggestion is never offered
  const stored = await db.rpc("ai_suggestion_store", { p_conversation_id: row.conversation_id, p_body: out.output, p_nonce: randomUUID() });
  // C600 fix round 1 (L4): on our own funding client a suggestion with an amount is refused (AR005, as AI_AMOUNT) and none is offered
  if (stored.error?.code === "AR005") return "skipped";
  if (stored.error?.code === "AI001" || stored.error?.code === "AI002") return "skipped"; // AIO-1 fix round 1 (security L1): turned off meanwhile
  must(stored, "store the suggestion");
  return "suggested";
}
