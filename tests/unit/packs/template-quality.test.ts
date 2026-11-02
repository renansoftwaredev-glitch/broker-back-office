// Task 100a: the template quality bar (docs/templates/quality-bar.md), checked on every workflow template of every pack, shared and per
// pack. Each rule id (Q1 …) is the bar's. A template is named by the file that defines it ("shared", or the pack key) and its key, so a
// shared template is reported once whichever packs carry it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { actionSpec } from "@/lib/automation/catalog";
import { isStatusOnly } from "@/lib/automation/content";
import { parseDefinition, type WorkflowDefinition, type WorkflowNode, walkNodes } from "@/lib/automation/definition";
import { placeholderKeys, renderText } from "@/lib/automation/placeholders";
import { textValue } from "@/lib/automation/registry";
import { GSM_BASIC, GSM_EXTENDED, SHORTENERS } from "@/lib/conversations/compose";
import { claimProblems } from "@/lib/funding/claims";
import { loadAllPacks } from "@/lib/packs/load";
import type { PackDefinition } from "@/lib/packs/schema";

const packs = loadAllPacks();
const readPacksFile = (path: string): Record<string, unknown> => JSON.parse(readFileSync(join("packs", path), "utf8")) as Record<string, unknown>;
const ownKeys = (path: string) => new Set(Object.keys((readPacksFile(path).workflows as Record<string, unknown> | undefined) ?? {}));
const sidecar = readPacksFile("template-sources.json") as {
  sources: Record<string, string>;
  waits: Record<string, Record<string, Record<string, { why: string; sources: string[]; assumption: boolean; test?: string }>>>;
};

/** The file that defines a pack's template: the overlay's own, else the base's own, else the shared file. */
function definedIn(p: PackDefinition, key: string): string {
  if (p.key !== p.archetype && ownKeys(`overlays/${p.key}.json`).has(key)) return p.key;
  if (ownKeys(`base/${p.archetype}.json`).has(key)) return p.archetype;
  return "shared";
}

// ---------------------------------------------------------------- types

type Type =
  | "speed" | "missed_call" | "referral_in" | "reminders" | "no_show" | "review" | "review_reply" | "estimate" | "invoice_due" | "invoice_chase"
  | "pay_request" | "failed_payment" | "receipt" | "renewal" | "notice" | "nurture" | "reactivation" | "win_back" | "referral" | "onboarding" | "internal"
  | "service_reminder" | "rebook" | "outreach";

// Every template key has a type, so a new template must say what it is.
const TYPES: Record<string, Type> = {
  speed_to_lead: "speed",
  missed_call_text_back: "missed_call",
  partner_referral_received: "referral_in",
  appointment_reminders: "reminders",
  no_show_rebook: "no_show",
  review_request: "review",
  review_reply: "review_reply",
  daily_digest: "internal",
  invoice_reminders: "invoice_due",
  invoice_chaser: "invoice_chase",
  payment_receipt: "receipt",
  estimate_follow_up: "estimate",
  subscription_reminder: "renewal",
  renewal_notice_annual: "renewal", // Task 100b
  failed_payment: "failed_payment",
  payment_recovered: "receipt",
  plan_change: "notice",
  payment_link_on_complete: "pay_request",
  deposit_on_won: "pay_request",
  agency_sales_checklists: "internal",
  agency_onboarding_checklists: "internal",
  agency_a2p_status: "notice",
  agency_contract_signed: "onboarding",
  agency_dunning: "failed_payment",
  // Task 100c: the missing templates (research section 5) and the real-time reply alert (4.5)
  reply_alert: "internal",
  seasonal_tune_up: "service_reminder",
  storm_check_in: "reactivation",
  conflict_check_notice: "notice",
  second_visit_rebook: "rebook",
  member_welcome: "onboarding",
  win_back_lapsed: "win_back",
  lead_nurture: "nurture",
  referral_ask: "referral",
  win_back_lost: "win_back",
  // Task 101: the engine gaps' templates
  estimate_viewed_nudge: "estimate",
  low_star_review_alert: "internal",
  late_cancel_refill: "internal",
  // Task R6b-2 (lead engine spec rev 8 "Sequences"): Trifecta's prospecting sequence, and the clients' win-back of 2 emails 5 business days
  // apart. Fix round 1 (review M9): the bar's win-back allows 2 emails now, as the spec asks; winback_2 is linted as a reactivation because
  // it is started once for a list (winback_start, one at a time per template), not per contact, so the ask-once tag (Q15) is not its guard
  prospecting_3: "outreach",
  // Task R5d-4 (D23): the job-estimate packs' text when the team sets "On the way" (one transactional text, once per change)
  on_the_way: "notice",
  winback_2: "reactivation",
};
// Task 101: the agency is paid through its own event (agency.payment_received), which its dunning's payment goal is.
const PAYMENT_GOAL: Record<string, string> = { agency_dunning: "agency.payment_received" };

const MARKETING: readonly Type[] = ["review", "estimate", "nurture", "reactivation", "win_back", "referral", "rebook", "outreach"];
const STOP_ON_REPLY: readonly Type[] = ["speed", "no_show", "estimate", "nurture", "reactivation", "win_back", "referral", "invoice_chase", "review", "rebook", "service_reminder", "outreach"];
const CHASE: readonly Type[] = ["invoice_due", "invoice_chase", "pay_request", "failed_payment", "estimate"];
const ONCE_PER_RECORD: readonly Type[] = ["invoice_due", "invoice_chase", "estimate", "failed_payment"];
const ASK_ONCE: readonly Type[] = ["review", "referral", "win_back", "rebook"];
const ENDS_WITH_A_PERSON: readonly Type[] = ["speed", "no_show", "estimate", "invoice_chase", "pay_request", "failed_payment", "nurture", "reactivation", "win_back", "outreach"];

// 6.2: the goals each type needs; message.replied is also met by stop_on_reply
const REQUIRED_GOALS: Partial<Record<Type, string[]>> = {
  speed: ["message.replied", "appointment.booked", "team.replied"],
  reminders: ["appointment.cancelled", "appointment.reschedule_requested"],
  no_show: ["appointment.booked"],
  review: ["link.clicked", "review.received"],
  estimate: ["estimate.accepted", "estimate.declined", "estimate.expired", "message.replied", "invoice.voided"],
  invoice_chase: ["payment.received", "payment.disputed", "message.replied", "invoice.voided"],
  failed_payment: ["payment.received"],
  nurture: ["message.replied", "appointment.booked"],
  reactivation: ["message.replied", "appointment.booked"],
  win_back: ["message.replied", "appointment.booked"],
  referral: ["message.replied"],
  rebook: ["message.replied", "appointment.booked"],
  outreach: ["message.replied", "appointment.booked"],
};

// 6.3: texts, emails and call tasks on the longest path; a window in days counts only what goes inside it ([A] unless the bar names a source)
type Cap = { sms: number; email: number; call: number; smsDays?: number; emailDays?: number; perMonth?: boolean };
const CAPS: Partial<Record<Type, Cap>> = {
  speed: { sms: 3, smsDays: 7, email: 5, emailDays: 30, call: 6 },
  missed_call: { sms: 1, email: 1, call: 1 },
  reminders: { sms: 4, email: 2, call: 1 },
  no_show: { sms: 2, email: 2, call: 2 },
  review: { sms: 1, email: 1, call: 0 },
  estimate: { sms: 3, email: 5, emailDays: 30, call: 2 },
  invoice_chase: { sms: 3, email: 3, call: 1 },
  failed_payment: { sms: 3, email: 4, call: 1 },
  renewal: { sms: 1, email: 2, call: 0 },
  nurture: { sms: 1, email: 2, call: 0, perMonth: true },
  reactivation: { sms: 1, email: 2, call: 1 },
  win_back: { sms: 1, email: 2, call: 1 }, // fix round 1 (review M9): the spec's "Win-back, 2 emails"
  referral: { sms: 1, email: 1, call: 0 },
  rebook: { sms: 1, email: 1, call: 1 }, // [A], as a win-back
  service_reminder: { sms: 1, email: 1, call: 1 }, // [A]
  outreach: { sms: 0, email: 3, call: 0 }, // lead engine spec rev 8: 3 emails, never a text or a call task
};

// ---------------------------------------------------------------- paths

type Action = Extract<WorkflowNode, { type: "action" }>;
// guarded: the step sits in an event wait's timeout list, so the event it waits for (a payment, a reply) already stops it.
// answered: the path took an event wait's event (the person paid or replied), not its timeout.
type Hit = { node: Action; at: number; guarded: boolean };
type Path = { hits: Hit[]; at: number; ended: boolean; answered: boolean };
// A record wait's time is the record's (a visit, a due date), far from the start: its sends are counted on their own clock.
const RECORD = 10_000_000;

function walk(list: WorkflowNode[], start: Path[], guarded = false): Path[] {
  let current = start;
  for (const node of list) current = current.flatMap((p) => (p.ended ? [p] : stepPaths(node, p, guarded)));
  return current;
}
function stepPaths(node: WorkflowNode, p: Path, guarded: boolean): Path[] {
  switch (node.type) {
    case "action":
      return [{ ...p, hits: [...p.hits, { node, at: p.at, guarded }] }];
    case "exit":
      return [{ ...p, ended: true }];
    case "wait": {
      const w = node.wait;
      if (w.kind === "duration") return [{ ...p, at: p.at + w.minutes }];
      if (w.kind === "record") return [{ ...p, at: Math.max(p.at, RECORD + w.offset_minutes) }];
      if (w.kind === "event" || w.kind === "conditions")
        return [{ ...p, answered: true }, ...walk(w.on_timeout, [{ ...p, at: p.at + (w.timeout_minutes ?? node.max_days * 1440) }], true)];
      return [p];
    }
    case "if_else":
      return [...node.branches.flatMap((b) => walk(b.nodes, [p], guarded)), ...walk(node.else, [p], guarded)];
    case "split":
      return node.paths.flatMap((x) => walk(x.nodes, [p], guarded));
    case "approval":
      return [p, ...walk(node.on_timeout, [p], guarded).map((q) => ({ ...q, ended: true }))];
    default:
      return [p];
  }
}
const allPaths = (def: WorkflowDefinition) => walk(def.nodes, [{ hits: [], at: 0, ended: false, answered: false }]);

const sends = (node: Action) => !!actionSpec(node.kind)?.sends;
const channelOf = (node: Action): "sms" | "email" =>
  node.kind === "send_sms" ? "sms" : node.kind === "send_email" ? "email" : textValue(node.params, "channel") === "sms" ? "sms" : "email";
const messagesOn = (path: Path) => path.hits.filter((h) => sends(h.node));

// The customer-facing texts of a step: a text's body, its email fallback's subject and body, an email's subject and body.
const smsBody = (node: Action) => (node.kind === "send_sms" ? (textValue(node.params, "body") ?? "") : "");
const emailParts = (node: Action): { subject: string; body: string } | null =>
  node.kind === "send_email"
    ? { subject: textValue(node.params, "subject") ?? "", body: textValue(node.params, "body") ?? "" }
    : node.kind === "send_sms" && textValue(node.params, "email_fallback.body") !== undefined
      ? { subject: textValue(node.params, "email_fallback.subject") ?? "", body: textValue(node.params, "email_fallback.body") ?? "" }
      : null;
const allText = (node: Action) => [smsBody(node), emailParts(node)?.subject ?? "", emailParts(node)?.body ?? ""].join("\n");

// ---------------------------------------------------------------- text rules

// GSM-7 (3GPP 23.038): the basic set, and the extension set whose characters count twice (S88): the composer's own (Task R4a-2)
// 6.5: each value at its longest [A]
const BUDGET: Record<string, number> = {
  "contact.first_name": 15, "contact.last_name": 20, "business.name": 35, "business.phone": 14, "appointment.when": 30, "event.caller": 15,
  "invoice.number": 12, "estimate.number": 12, "business.booking_link": 60, "business.review_link": 100, "business.address": 80,
  "review.link": 110, "invoice.link": 110, "estimate.link": 110, "invoice.pay_link": 110, "opportunity.name": 40,
};
const budget = (key: string) => BUDGET[key] ?? 20;
const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;
const unfilled = (text: string) => text.replace(PLACEHOLDER, "");
/** A text's worst-case length in GSM-7 units, with the name and STOP line the engine adds to a first text that lacks them. */
function smsUnits(body: string, first: boolean): number {
  let units = [...unfilled(body)].reduce((n, ch) => n + (GSM_EXTENDED.has(ch) ? 2 : 1), 0);
  for (const key of [...body.matchAll(PLACEHOLDER)].map((m) => (m[1] ?? "").trim())) units += budget(key);
  if (first && !body.includes("{{business.name}}")) units += 35 + 2;
  if (first && !/reply\s+stop/i.test(body)) units += 23;
  return units;
}
const segments = (units: number) => (units <= 160 ? 1 : Math.ceil(units / 153));

const words = (list: string[]) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}])`, "iu");
// 6.6 block lists [A], starting points
const SHAFT = words(["sex", "sexy", "adult", "alcohol", "beer", "wine", "liquor", "firearm", "firearms", "ammunition", "gun", "guns", "tobacco", "vape", "cigar", "cannabis", "marijuana", "CBD", "gambling", "casino"]);
const GUARANTEE = words(["guarantee", "guaranteed", "guarantees"]);
const INCENTIVE = words(["discount", "free", "gift card", "coupon", "$ off", "% off", "reward", "rewards", "enter to win", "in exchange"]);
const THREAT = words(["lawsuit", "sue", "legal action", "attorney", "collections", "collections agency", "credit bureau", "credit report"]);
const DEDUCTIBLE = words(["waive", "waived", "absorb", "rebate", "cover your deductible", "covered by insurance", "free roof", "no out-of-pocket", "covered"]);
const LAW_FACTS = words(["what happened", "details", "detail", "describe", "facts", "injury", "injuries", "accident"]);
const LINK_KEYS = ["review.link", "invoice.link", "estimate.link", "invoice.pay_link", "business.booking_link", "business.review_link"];

// Q19: the stages that mean the work is done or paid, by pipeline (review I1, M1: a stage named by key is not enough, "won" is not done)
const REVIEW_STAGES = new Set(["delivery/paid", "delivery/completed", "delivery/live", "onboarding_90/eight_visits_30_days", "past_client/review_requested", "business_funding/funded"]);

// Q12: the steps that may send on a closed day
const SEND_ANYWAY_OK = new Set(["missed_call_text_back:n_sorry001", "appointment_reminders:n_confirm1"]);

// ---------------------------------------------------------------- the check

function problems(p: PackDefinition, key: string, raw: unknown, from: string): string[] {
  const out: string[] = [];
  const add = (rule: string, message: string) => out.push(`${rule}: ${message}`);
  const parsed = parseDefinition(raw, "strict");
  if (!parsed.ok) return ["PARSE: does not parse"];
  const def = parsed.def;
  const type = TYPES[key];
  if (!type) return [`TYPE: ${key} has no type in TYPES`];
  const nodes = walkNodes(def).map(({ node }) => node);
  const actions = nodes.filter((n): n is Action => n.type === "action");
  const messages = actions.filter(sends);
  const paths = allPaths(def);
  const longest = Math.max(0, ...paths.map((path) => messagesOn(path).length));
  const goals = new Set(def.goals.map((g) => g.on));
  if (def.settings.stop_on_reply) goals.add("message.replied");

  // Q1: messages at two or more times, outside an event wait's timeout list, need a goal that ends them
  const sequence = paths.some((path) => new Set(messagesOn(path).filter((h) => !h.guarded).map((h) => h.at)).size >= 2);
  if (sequence && def.goals.length === 0 && !def.settings.stop_on_reply) add("Q1", "messages at two or more times and no goal");
  for (const required of REQUIRED_GOALS[type] ?? []) {
    const goal = required === "payment.received" ? (PAYMENT_GOAL[key] ?? required) : required;
    if (longest >= 1 && !goals.has(goal)) add("Q1", `needs the goal ${goal}`);
  }
  // Q2
  if (STOP_ON_REPLY.includes(type) && longest >= 1 && !goals.has("message.replied")) add("Q2", "does not stop on a reply");
  // Q3
  for (const node of messages) {
    const want = MARKETING.includes(type) ? "marketing" : "transactional";
    if (node.purpose !== want) add("Q3", `${node.id} should be ${want}`);
  }
  // Q4
  const firstSms = nodes.find((n): n is Action => n.type === "action" && n.kind === "send_sms");
  if (firstSms && (!/reply stop/i.test(smsBody(firstSms)) || !smsBody(firstSms).includes("{{business.name}}"))) add("Q4", `${firstSms.id} lacks the business name or "Reply STOP"`);
  // Q5
  const cap = CAPS[type];
  if (cap) {
    for (const path of paths) {
      const sent = messagesOn(path);
      const count = (channel: "sms" | "email", days?: number) => sent.filter((h) => channelOf(h.node) === channel && (days === undefined || h.at < days * 1440)).length;
      const calls = path.hits.filter((h) => h.node.kind === "create_task").length;
      if (cap.perMonth) {
        for (const h of sent) {
          const month = (channel: "sms" | "email") => sent.filter((x) => channelOf(x.node) === channel && x.at >= h.at && x.at < h.at + 30 * 1440).length;
          if (month("sms") > cap.sms || month("email") > cap.email) add("Q5", `more than ${cap.sms} text and ${cap.email} emails in a month`);
        }
      } else {
        if (count("sms", cap.smsDays) > cap.sms) add("Q5", `more than ${cap.sms} texts`);
        if (count("email", cap.emailDays) > cap.email) add("Q5", `more than ${cap.email} emails`);
      }
      if (calls > cap.call) add("Q5", `more than ${cap.call} call tasks`);
    }
  }
  // Q6
  for (const node of nodes.filter((n) => n.type === "wait")) {
    const entry = sidecar.waits[from]?.[key]?.[node.id];
    if (!entry) add("Q6", `${node.id} has no reason in template-sources.json`);
    else if (entry.sources.some((s) => !Object.hasOwn(sidecar.sources, s))) add("Q6", `${node.id} names a source the registry lacks`);
    else if (entry.sources.length === 0 && !(entry.assumption && entry.test)) add("Q6", `${node.id} has no source and no test for its assumption`);
  }
  // a stale trigger's days are a wait too (review M3)
  for (const trigger of def.triggers.filter((t) => t.kind === "opportunity.stale")) {
    const entry = sidecar.waits[from]?.[key]?.[trigger.id];
    if (!entry) add("Q6", `${trigger.id} has no reason in template-sources.json`);
    else if (entry.sources.length === 0 && !(entry.assumption && entry.test)) add("Q6", `${trigger.id} has no source and no test for its assumption`);
  }
  // Q7, Q8, Q9, Q10
  for (const node of messages) {
    const body = smsBody(node);
    if (body) {
      if (segments(smsUnits(body, node === firstSms)) > 2) add("Q7", `${node.id} is more than 2 segments`);
      const odd = [...unfilled(body)].find((ch) => !GSM_BASIC.has(ch) && !GSM_EXTENDED.has(ch));
      if (odd) add("Q8", `${node.id} has a character outside GSM-7: ${JSON.stringify(odd)}`);
      if (SHAFT.test(unfilled(body))) add("Q9", `${node.id} has a word carriers filter`);
      if (LINK_KEYS.some((k) => placeholderKeys(body).includes(k)) && !body.includes("{{business.name}}")) add("Q10", `${node.id} has a link and does not name the business`);
    }
    const text = unfilled(allText(node));
    if (GUARANTEE.test(text)) add("Q9", `${node.id} promises a guarantee`);
    if (type === "review" && INCENTIVE.test(text)) add("Q9", `${node.id} offers an incentive for a review`);
    if (CHASE.includes(type) && THREAT.test(text)) add("Q9", `${node.id} threatens`);
    if (p.key === "roofing" && DEDUCTIBLE.test(text)) add("Q9", `${node.id} suggests a deductible waiver`);
    if (SHORTENERS.test(allText(node)) || /https?:\/\//i.test(allText(node))) add("Q10", `${node.id} has a typed or shortened link`);
  }
  // Q11. Task R6b-2: a prospecting email carries the outreach footer instead (spec "Footer": the sender, the company, the postal address,
  // why they got it, the way out), built by the renderer and checked by the send gate (R6c-3); O1 below holds it to its checked text
  for (const node of messages.filter((n) => n.purpose === "marketing" && type !== "outreach")) {
    const email = emailParts(node);
    if (!email) continue;
    if (!email.body.includes("{{business.address}}")) add("Q11", `${node.id}'s marketing email lacks {{business.address}}`);
    if (!`${email.subject}\n${email.body}`.includes("{{business.name}}")) add("Q11", `${node.id}'s marketing email does not name the business`);
    if (/^\s*(re|fwd?)\s*:/i.test(email.subject) || (/[A-Z]{4}/.test(unfilled(email.subject)) && unfilled(email.subject) === unfilled(email.subject).toUpperCase())) add("Q11", `${node.id}'s subject is not honest`);
  }
  // O1 (Task R6b-2, EN428 C3): a prospecting email sends exactly a checked draft, its subject and its body, nothing added
  if (type === "outreach") {
    const drafts = new Set(actions.filter((n) => n.kind === "ai_draft" && textValue(n.params, "mode") === "outreach").map((n) => textValue(n.params, "name")));
    for (const node of messages) {
      const email = emailParts(node);
      const name = /^\{\{draft\.([a-z][a-z0-9_]*)\}\}$/.exec(email?.body ?? "")?.[1];
      if (!email || !name || !drafts.has(name) || email.subject !== `{{draft.${name}_subject}}`) add("O1", `${node.id} does not send exactly a checked prospecting draft`);
    }
  }
  // Q12
  const w = def.settings.send_window;
  if (w && (w.start < "09:00" || w.end > "20:00" || (w.weekdays.includes(0) && w.start < "12:00"))) add("Q12", "sending hours wider than 09:00 to 20:00");
  for (const node of actions.filter((n) => n.send_anyway)) {
    if (!SEND_ANYWAY_OK.has(`${key}:${node.id}`) || node.purpose === "marketing") add("Q12", `${node.id} sends on closed days`);
  }
  // Q13
  for (const path of paths) {
    const sent = messagesOn(path);
    const marketingTexts = sent.filter((h) => h.node.purpose === "marketing" && channelOf(h.node) === "sms");
    if (marketingTexts.some((h, i) => i > 0 && h.at - marketingTexts[i - 1]!.at < 1440)) add("Q13", "two marketing texts less than 24 hours apart");
    if (CHASE.includes(type) && sent.some((h, i) => i > 0 && h.at - sent[i - 1]!.at < 1440)) add("Q13", "two payment or estimate messages less than a day apart");
  }
  // Q14
  // the longest paths (the person who never answers) end with a task, an alert or an explicit exit
  if (ENDS_WITH_A_PERSON.includes(type) && longest >= 2) {
    const personAtEnd = (path: Path) => path.ended || ["create_task", "internal_notice"].includes(path.hits.at(-1)?.node.kind ?? "");
    const unanswered = paths.filter((path) => !path.answered);
    const most = Math.max(0, ...unanswered.map((path) => messagesOn(path).length));
    if (unanswered.filter((path) => messagesOn(path).length === most).some((path) => !personAtEnd(path))) add("Q14", "does not end with a task, an alert or an exit");
  }
  for (const node of messages) if (node.on_fail?.mode === "stop") add("Q14", `${node.id} stops the run when it fails`);
  // Q15
  if (ONCE_PER_RECORD.includes(type) && def.settings.subject === "invoice" && def.settings.reentry !== "never") add("Q15", "can start twice for one record");
  if (ASK_ONCE.includes(type)) {
    const checked = nodes.flatMap((n) =>
      n.type === "if_else" ? n.branches.flatMap((b) => (b.nodes.some((x) => x.type === "exit") ? b.when.any.flatMap((s) => s.all).filter((c) => c.field === "contact.tags" && c.op === "contains").map((c) => String(c.value)) : [])) : [],
    );
    // the tag an add_tag step sets, or the one a message sets when it goes (tag_when_sent, Task 92-8 EN245 a)
    const setTag = (n: WorkflowNode) => (n.type !== "action" ? undefined : n.kind === "add_tag" ? textValue(n.params, "tag") : sends(n) ? textValue(n.params, "tag_when_sent") : undefined);
    const tagged = actions.map(setTag);
    if (!checked.some((tag) => tagged.includes(tag))) add("Q15", "does not check and set a tag, so a person can be asked twice");
    // Fix round 3 (R2-I1), in this order: the asked check, "end their other runs" (a run per record), the waits and the checks after them,
    // the message that sets the tag as it goes. Task 92-8 (R3-m1): the first message sets it itself ("Tag the contact when it goes"), never
    // a step of its own: a tag set before the message, even right before it, stays set when a reply or a goal ends the run while the message
    // waits for a wait, quiet hours or a closed day, and the person is never asked. Two starts for one person are the "end their other
    // runs" step's job.
    const claim = nodes.findIndex((n) => checked.includes(setTag(n) ?? ""));
    const claimTag = claim >= 0 ? (setTag(nodes[claim]!) ?? "") : "";
    const reads = (n: WorkflowNode) =>
      n.type === "if_else" && n.branches.some((b) => b.nodes.some((x) => x.type === "exit") && b.when.any.some((set) => set.all.some((c) => c.field === "contact.tags" && c.op === "contains" && c.value === claimTag)));
    const asked = nodes.findIndex(reads);
    const firstSend = nodes.findIndex((n) => n.type === "action" && sends(n));
    if (claim >= 0 && !(asked >= 0 && asked < claim && claim <= firstSend)) add("Q15", "does not check the asked tag first and set it with the first message");
    if (claim >= 0 && claim !== firstSend) add("Q15", "sets its asked tag in a step of its own, so a reply or a goal before the message goes leaves it set with nothing asked");
    // a run per record: two started together for one person both pass the check, so the first ends the other, after the check (ended first,
    // a second start would end the waiting run and stop at the check: nobody asked) and before any wait; after its wait it reads the tag
    // again (a run that started meanwhile may have asked)
    if (def.settings.subject !== "contact") {
      const firstWait = nodes.findIndex((n) => n.type === "wait");
      const oneRun = nodes.findIndex((n) => n.type === "action" && n.kind === "workflow.remove" && (n.params as { from?: unknown }).from === "other_runs");
      if (oneRun < 0 || oneRun < asked || (firstWait >= 0 && oneRun > firstWait)) add("Q15", "runs per record and does not end the person's other runs after its check and before it waits");
      const lastWait = nodes.slice(0, Math.max(claim, 0)).findLastIndex((n) => n.type === "wait");
      if (claim >= 0 && lastWait >= 0 && !nodes.slice(lastWait, claim).some(reads)) add("Q15", "does not read the asked tag again after its wait");
    }
  }
  // Q16, the part a check can make: a reminder never waits until after the visit (review M1)
  if (type === "reminders") {
    for (const node of nodes) if (node.type === "wait" && node.wait.kind === "record" && node.wait.offset_minutes > 0) add("Q16", `${node.id} waits until after the visit`);
  }
  // Q19
  if (type === "review") {
    if (actions.some((n) => n.kind === "ai_classify")) add("Q19", "sorts people before asking");
    // the asked-once tags, and whether the paid invoice is a deposit or a part payment (a deposit is not the work done: review M11, R1-I1,
    // Task 101)
    const otherConditions = nodes.some(
      (n) => n.type === "if_else" && n.branches.some((b) => b.when.any.some((s) => s.all.some((c) => !["contact.tags", "invoice.part_payment", "invoice.deposit"].includes(c.field)))),
    );
    if (otherConditions) add("Q19", "branches on something other than the already-asked tag or a deposit or part payment");
    for (const path of paths) if (messagesOn(path).filter((h) => placeholderKeys(allText(h.node)).includes("review.link")).length > 2) add("Q19", "more than two asks");
    for (const trigger of def.triggers) {
      const params = (trigger.params ?? {}) as { pipeline_key?: string; stage_key?: string; stage_kind?: string };
      const ok = ["appointment.completed", "invoice.paid", "payment.received"].includes(trigger.kind) || (trigger.kind === "opportunity.stage_entered" && REVIEW_STAGES.has(`${params.pipeline_key}/${params.stage_key}`));
      if (!ok) add("Q19", `starts on ${trigger.kind}${params.stage_kind ? ` (${params.stage_kind})` : ""}, not when the work is done or paid`);
    }
  }
  // Q20
  const LINK_FOR: Partial<Record<Type, string[]>> = { estimate: ["estimate.link"], invoice_chase: ["invoice.link", "invoice.pay_link"], invoice_due: ["invoice.link", "invoice.pay_link"], pay_request: ["invoice.pay_link", "invoice.link"] };
  for (const node of messages.filter((n) => n.kind === "send_sms" || n.kind === "send_email")) {
    const want = LINK_FOR[type];
    if (want && !want.some((k) => placeholderKeys(allText(node)).includes(k))) add("Q20", `${node.id} has no link to the ${type === "estimate" ? "estimate" : "invoice"}`);
  }
  // Q21
  if (type === "renewal") {
    for (const node of messages) {
      const text = allText(node);
      // a status-only client's events carry no amount (EN10), so its notice names where the amount is
      const amount = isStatusOnly(p.key) ? /amount/i.test(text) : text.includes("{{event.amount}}");
      if (!amount || !text.includes("{{event.frequency}}") || !/cancel/i.test(text)) add("Q21", `${node.id} does not state the amount, how often and how to cancel`);
    }
  }
  // Q22
  for (const node of actions.filter((n) => n.kind === "payment.create_link")) {
    const amount = (node.params as { amount?: unknown }).amount;
    if (typeof amount === "object" && amount !== null && "deal_percent_bp" in amount) add("Q22", `${node.id} fixes its own deposit percent`);
  }
  // Q24
  if (p.key === "law-firm") {
    for (const node of messages) if (LAW_FACTS.test(unfilled(smsBody(node)))) add("Q24", `${node.id} asks for the facts by text`);
    if (from === "law-firm" && messages.length && def.triggers.some((t) => ["opportunity.stale", "schedule", "manual"].includes(t.kind))) add("Q24", "starts without the person's own inquiry");
  }
  // Q29
  if (type === "speed" || type === "missed_call" || type === "referral_in") {
    const told = actions.some((n) => n.kind === "internal_notice" && ["email", "in_app"].every((c) => ((n.params as { channels?: string[] }).channels ?? ["task", "email"]).includes(c)));
    if (!told) add("Q29", "does not tell the team by email and in the app");
    if (!actions.some((n) => n.kind === "create_task" && (n.params as { due_in_hours?: number }).due_in_hours === 0)) add("Q29", "has no call task due now");
  }
  // F1: a funding client's offers never go by text
  if (p.key === "funding" && ["estimate", "nurture", "reactivation", "win_back", "referral"].includes(type) && messages.some((n) => channelOf(n) === "sms")) add("F1", "a funding offer by text");
  return out;
}

// Fix round 3 (R2-I1) and Task 92-8 (R3-m1): Q15 fails, on the real review request, the asked tag set by a step of its own (before the wait,
// right before the message, or after it) instead of by the message as it goes.
test("Q15 fails an asked tag set by a step of its own, before or after the message", () => {
  const p = packs.find((x) => x.key === "hvac")!;
  const raw = p.workflows!.review_request!.definition as WorkflowDefinition;
  const sendAt = (nodes: WorkflowNode[]) => nodes.findIndex((n) => n.type === "action" && n.kind === "send_sms");
  const ownStep = (place: (nodes: WorkflowNode[]) => number) => {
    const def = structuredClone(raw);
    const send = def.nodes[sendAt(def.nodes)] as Action;
    const tag = (send.params as { tag_when_sent?: string }).tag_when_sent!;
    delete (send.params as { tag_when_sent?: string }).tag_when_sent;
    def.nodes.splice(place(def.nodes), 0, { id: "n_tagged01", type: "action", kind: "add_tag", params: { tag } });
    return def;
  };
  const q15 = (def: WorkflowDefinition) => problems(p, "review_request", def, "job-estimate").filter((line) => line.startsWith("Q15"));
  expect(q15(raw)).toEqual([]);
  const OWN = "Q15: sets its asked tag in a step of its own, so a reply or a goal before the message goes leaves it set with nothing asked";
  expect(q15(ownStep((nodes) => nodes.findIndex((n) => n.type === "split")))).toContain(OWN);
  expect(q15(ownStep(sendAt))).toContain(OWN);
  expect(q15(ownStep((nodes) => sendAt(nodes) + 1))).toContain("Q15: does not check the asked tag first and set it with the first message");
});

// Task R6b-2: O1 fails a prospecting email that adds anything to its checked draft, or sends another draft's subject
test("O1 fails a prospecting email that is not exactly its checked draft", () => {
  const p = packs.find((x) => x.key === "ai-agency")!;
  const raw = p.workflows!.prospecting_3!.definition as WorkflowDefinition;
  const o1 = (change: (send: Action) => void) => {
    const def = structuredClone(raw);
    change(def.nodes.find((n): n is Action => n.type === "action" && n.kind === "send_email")!);
    return problems(p, "prospecting_3", def, "ai-agency").filter((line) => line.startsWith("O1"));
  };
  expect(o1(() => {})).toEqual([]);
  expect(o1((send) => void ((send.params as { body: string }).body = "{{draft.first}}\n\n{{business.address}}"))).toHaveLength(1);
  expect(o1((send) => void ((send.params as { subject: string }).subject = "{{draft.second_subject}}"))).toHaveLength(1);
});

// Q21, across a pack: a pack that reminds before a renewal also gives annual plans a notice 30 or more days ahead
function renewalProblems(p: PackDefinition): string[] {
  const defs = Object.values(p.workflows ?? {}).map((t) => t.definition as WorkflowDefinition);
  const reminds = defs.some((d) => d.triggers.some((t) => t.kind === "subscription.charge_upcoming"));
  const annual = defs.some((d) =>
    d.triggers.some((t) => {
      const params = (t.params ?? {}) as { days_before?: number; interval?: string };
      return t.kind === "subscription.renewal_notice" && (params.days_before ?? 0) >= 30 && (params.interval === undefined || params.interval === "year");
    }),
  );
  return reminds && !annual ? ["Q21: no notice 30 or more days before an annual plan renews"] : [];
}

const found = (() => {
  const all: Record<string, Set<string>> = {};
  const detail: Record<string, Set<string>> = {};
  const note = (name: string, list: string[]) => {
    for (const line of list) {
      (all[name] ??= new Set()).add(line.split(":")[0]!);
      (detail[name] ??= new Set()).add(line);
    }
  };
  for (const p of packs) {
    for (const [key, t] of Object.entries(p.workflows ?? {})) {
      const from = definedIn(p, key);
      note(`${from}:${key}`, problems(p, key, t.definition, from));
    }
    note(`pack:${p.key}`, renewalProblems(p));
  }
  return {
    codes: Object.fromEntries(Object.entries(all).map(([k, v]) => [k, [...v].sort()])),
    detail: Object.fromEntries(Object.entries(detail).map(([k, v]) => [k, [...v].sort()])),
  };
})();


// 100a recorded what the templates failed then (task-100-report.md); 100b and 100c fixed every one.
test("every template meets the quality bar", () => {
  expect(found.codes, JSON.stringify(found.detail, null, 1)).toEqual({});
});

test("the lint's own rules: segments, GSM-7 and the path walk", () => {
  expect(segments(160)).toBe(1);
  expect(segments(161)).toBe(2);
  expect(segments(306)).toBe(2);
  expect(segments(307)).toBe(3);
  expect(smsUnits("Hi {{contact.first_name}}", false)).toBe(3 + 15);
  expect(smsUnits("a [b]", false)).toBe(7);
  expect(smsUnits("Hi", true)).toBe(2 + 37 + 23);
  const def = { nodes: [
    { id: "n_aaaaaa1", type: "action", kind: "send_sms", params: { body: "x" } },
    { id: "n_aaaaaa2", type: "wait", wait: { kind: "event", event: "message.replied", timeout_minutes: 60, on_timeout: [{ id: "n_aaaaaa3", type: "action", kind: "send_sms", params: { body: "y" } }] }, max_days: 1 },
    { id: "n_aaaaaa4", type: "if_else", branches: [{ label: "a", when: { any: [] }, nodes: [{ id: "n_aaaaaa5", type: "exit" }] }], else: [] },
    { id: "n_aaaaaa6", type: "action", kind: "send_email", params: { subject: "s", body: "b" } },
  ] } as unknown as WorkflowDefinition;
  const walked = allPaths(def).map((path) => path.hits.map((h) => `${h.node.id}@${h.at}${h.guarded ? "g" : ""}`).join(" "));
  expect(walked.sort()).toEqual(["n_aaaaaa1@0", "n_aaaaaa1@0 n_aaaaaa3@60g", "n_aaaaaa1@0 n_aaaaaa3@60g n_aaaaaa6@60", "n_aaaaaa1@0 n_aaaaaa6@0"].sort());
  expect(SHAFT.test("Wine night")).toBe(true);
  expect(SHAFT.test("Swine")).toBe(false);
  expect(INCENTIVE.test("get $ off")).toBe(true);
});

// Task R4a-2: every saved reply a pack ships meets the same bar as a template's text: the claims check (name and body), no typed or shortened
// link (Q10), a text GSM-7 only (Q8) and at most 2 texts with each value at its longest (Q7), only values a one-off message fills, and none
// that can go by text in a status-only pack (funding offers never go by text).
test("every saved reply meets the quality bar", () => {
  const problems: string[] = [];
  const full = {
    client: { name: "B", timezone: "America/Chicago", booking_url: "https://b.example/book", review_url: "https://b.example/r" },
    location: { phone: "+13125550100", address: "1 Main St" },
    contact: { first_name: "Ann", last_name: "Lee", email: "a@b.co" },
    opportunity: null, appointment: null, invoice: null, owner: null, drafts: {}, event: {}, vars: {}, links: { review: null, unsubscribe: null },
  };
  for (const p of packs) {
    for (const r of p.snippets ?? []) {
      const at = `${p.key}/${r.name}`;
      if ([...claimProblems(r.name), ...claimProblems(r.body)].length) problems.push(`${at}: a claim`);
      if (SHORTENERS.test(r.body) || /https?:\/\//i.test(r.body)) problems.push(`${at}: a typed or shortened link`);
      if (!renderText(r.body, full).ok) problems.push(`${at}: a value a one-off message does not fill`);
      if (r.channel === "email") continue;
      if (isStatusOnly(p.key)) problems.push(`${at}: can go by text in a status-only pack`);
      if ([...unfilled(r.body)].some((ch) => !GSM_BASIC.has(ch) && !GSM_EXTENDED.has(ch))) problems.push(`${at}: a character outside GSM-7`);
      if (segments(smsUnits(r.body, false)) > 2) problems.push(`${at}: more than 2 texts`);
    }
  }
  expect(problems).toEqual([]);
  const shared = JSON.parse(readFileSync(join("packs", "shared", "snippets.json"), "utf8")) as unknown[];
  expect(shared.length).toBeGreaterThanOrEqual(3);
  expect(shared.length).toBeLessThanOrEqual(5);
  for (const key of ["funding", "credit-repair"]) expect(packs.find((p) => p.key === key)?.snippets ?? []).toEqual([]);
  expect(packs.find((p) => p.key === "hvac")?.snippets?.length).toBe(shared.length);
});

// Task R5a-1: what each pack lets clients book (apply_pack seeds them with no price, and a "Book a visit" calendar). Every name passes the
// claims check; the lengths are [A]; funding books a consultation only; credit repair, on hold, books nothing.
test("every pack's services pass the claims check, with the lengths the brief set", () => {
  const services = (key: string) => (packs.find((p) => p.key === key)?.services ?? []).map((s) => `${s.name} ${s.duration_min}`);
  for (const p of packs) for (const s of p.services ?? []) expect(claimProblems(s.name), `${p.key}/${s.name}`).toEqual([]);
  expect(services("hvac")).toEqual(["Diagnostic visit 60", "Maintenance tune-up 90", "Install estimate 45"]);
  expect(services("plumbing")).toEqual(["Service call 60", "Maintenance inspection 60", "Install estimate 45"]);
  expect(services("roofing")).toEqual(["Roof inspection 60", "Estimate 45"]);
  expect(services("law-firm")).toEqual(["Free consultation 30"]);
  expect(services("funding")).toEqual(["Funding consultation 30"]);
  expect(services("credit-repair")).toEqual([]);
  expect([services("appointment"), services("consult"), services("visit")]).toEqual([["Appointment 60"], ["Consultation 30"], ["Visit 30"]]);
  for (const key of ["job-estimate", "membership", "b2b", "ai-agency"]) expect(services(key), key).toEqual([]);
});
