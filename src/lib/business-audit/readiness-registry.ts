// Task AR-3a (ai-readiness-spec.md revision 2.1, §6.2, §8.1, §8.3, §11, §14.1, §24 item 2): the owner interview's questions and the zod
// schema of its answers; the tasks it asks about, the roles and workflows (REFs) they map to and the parts built to order, with their
// weeks; the owner-facing name and line of each workflow, as Renan approved them (EN564); and the word check every sentence a prospect
// reads passes. Pure: the interview form (AR-2), the plan builder (AR-3b) and the report's facts check (AR-4a) import it. The registry
// mirrors docs/offers/ai-staff/README.md §2.2-2.3, §5 and §6; tests/unit/business-audit/readiness.test.ts fails when the two drift.
import { z } from "zod";
import { claimProblems, vendorProblem } from "@/lib/funding/claims";
import type { PackDefinition } from "@/lib/packs/schema";
import { normalise } from "@/lib/proposals/modules";

/** AR-1's business types (EN567), the business_type column's check; "how" is the how column's. */
export const BUSINESS_TYPES = ["job_estimate", "appointment", "membership", "consult", "hospitality_retail", "b2b_coaching", "property"] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];
export const HOW = ["phone", "video", "in_person"] as const;

/**
 * EN570: the one place the interview's business types meet the pack archetypes, which are spelled differently (job_estimate and
 * job-estimate, b2b_coaching and b2b). Property management has no pack yet (README §7 decision 11): its closest archetype is b2b
 * [A], "property owners are the clients, plus a resident service desk; no existing archetype fits exactly"
 * (docs/research/pain-points/new-industries.md §2.9).
 */
export const BUSINESS_TYPE_ARCHETYPES: Readonly<Record<BusinessType, PackDefinition["archetype"]>> = {
  job_estimate: "job-estimate", appointment: "appointment", membership: "membership", consult: "consult", hospitality_retail: "visit",
  b2b_coaching: "b2b", property: "b2b",
};

/** §6.2 M4: an audit industry sets the business type; med-spa is refused (BA009); an audit with no industry asks question 0b. */
export const PACK_BUSINESS_TYPES: Readonly<Record<string, BusinessType>> = { hvac: "job_estimate", plumbing: "job_estimate", roofing: "job_estimate", "law-firm": "consult" };

/** The answer choices, token to label (the token is what is stored; one list for the form, the schema and AR-1's fixtures). */
export const CHOICES = {
  how: { phone: "Phone", video: "Video", in_person: "In person" },
  business_type: {
    job_estimate: "Job and estimate", appointment: "Appointment", membership: "Membership", consult: "High-ticket consult",
    hospitality_retail: "Hospitality and retail", b2b_coaching: "B2B and coaching", property: "Property management",
  },
  // texts and calls are always answered, so they are not a choice
  message_channels: { email: "Email", web_chat: "Website chat", social: "Social media messages" },
  business_line: { business_number: "A business number", personal_cell: "A personal cell", both: "Both" },
  customer_records: { paper: "Paper", phone_contacts: "Phone contacts", spreadsheet: "A spreadsheet", software: "Software", several_places: "Several places" },
  card_payments: { stripe: "Stripe", authorize_net: "Authorize.net", square: "Square", paypal: "PayPal", nmi: "NMI", another: "Another", none: "None" },
  accounting: { quickbooks_online: "QuickBooks Online", xero: "Xero", other_software: "Other software", bookkeeper_only: "A bookkeeper only", nowhere_yet: "Nowhere yet" },
  list_export: { yes: "Yes", no: "No", not_sure: "Not sure" },
  marketing_consent: { yes: "Yes", some: "Some", no: "No", not_sure: "Not sure" },
  price_list: { yes: "Yes", no: "No" },
  review_link: { yes: "Yes", no: "No", not_sure: "Not sure" },
  handover_person: { yes: "Yes", no: "No" },
  approver: { owner: "You", office_manager: "An office manager", bookkeeper: "A bookkeeper", nobody_yet: "Nobody yet" },
  accountant: { yes: "Yes", no: "No" },
  kickoff: { yes: "Yes", no: "No" },
  goal: { time: "Buy back your time", money: "Make more money", save: "Save money" },
} as const;
export const MESSAGE_CHANNELS = ["email", "web_chat", "social"] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];
type CardChoice = keyof typeof CHOICES.card_payments;
type Goal = keyof typeof CHOICES.goal;

/** §11: the choices that name a product. No template inserts an answer's label ("your card processor", "your accounting software"). */
export const CHOICE_NAMES = [
  CHOICES.card_payments.stripe, CHOICES.card_payments.authorize_net, CHOICES.card_payments.square, CHOICES.card_payments.paypal,
  CHOICES.card_payments.nmi, CHOICES.accounting.quickbooks_online, CHOICES.accounting.xero,
] as const;

/** The roles (EN485) and each one's closest BLS job, May 2025 median an hour (README §6; money with no wage given, EN561 Q3). */
export const ROLES = {
  front_desk: { name: "Front Desk", bls: { job: "Receptionists", cents: 1827 } },
  sales_assistant: { name: "Sales Assistant", bls: { job: "Customer service representatives", cents: 2153 } },
  billing_clerk: { name: "Billing Clerk", bls: { job: "Billing and posting clerks", cents: 2332 } }, // $48,500 ÷ 2,080 h [computed]
  office_manager: { name: "Office Manager", bls: { job: "Secretaries and administrative assistants", cents: 2323 } },
  accountant: { name: "Accountant", bls: { job: "Bookkeeping, accounting and auditing clerks", cents: 2436 } },
  finance_agent: { name: "Finance Agent", bls: { job: "Accountants and auditors", cents: 4023 } },
  property_manager: { name: "Property Manager", bls: { job: "Property, real estate and community association managers", cents: 3365 } },
} as const;
export type RoleKey = keyof typeof ROLES;

export type PartKey = "B1" | "B2" | "B3" | "B4" | "B5" | "B6" | "B7" | "B8" | "B9" | "B10" | "B11" | "B12" | "B13" | "B14" | "B15" | "B18" | "B19" | "B20";
// README §5's weeks [A], read by §8.3's rules (the first number or range, "under 1" as 1, the rest ignored); `after` adds its
// predecessor's weeks (§9.2); `outside_approval` waits on someone else's review (B5 Meta's, B11 the accounting vendors', B18 partners').
// A part counts as built when its entry carries `evidence` (a path, as modules.ts does), set by the pull request that ships it, which
// edits README §5 in the same commit. B1 never carries one: it is built exactly when MODULES.ai_agents is live. Checked 2026-11-05: none.
type Part = { weeks: readonly [number, number]; after?: PartKey; outside_approval?: true; evidence?: string };
export const PARTS: Readonly<Record<PartKey, Part>> = {
  B1: { weeks: [6, 8] }, // voice receptionist
  B2: { weeks: [1, 1] }, // replies to texts after hours
  B3: { weeks: [2, 2] }, // inbound email
  B4: { weeks: [2, 3] }, // website chat
  B5: { weeks: [3, 5], outside_approval: true }, // Facebook and Instagram
  B6: { weeks: [3, 4] }, // forms
  B7: { weeks: [2, 3] }, // class and service-menu booking
  B8: { weeks: [1, 1] }, // team text alerts
  B9: { weeks: [1, 2] }, // date-field triggers
  B10: { weeks: [3, 3] }, // custom records
  B11: { weeks: [3, 4], outside_approval: true }, // accounting connector
  B12: { weeks: [2, 3] }, // document reading
  B13: { weeks: [1, 2] }, // approval queue
  B14: { weeks: [2, 3], after: "B11" }, // matching and reconciliation
  B15: { weeks: [2, 3], after: "B11" }, // finance reports
  B18: { weeks: [2, 4], outside_approval: true }, // software connections
  B19: { weeks: [2, 2] }, // more card processors
  B20: { weeks: [1, 1], after: "B10" }, // work-order template
};

// A part a workflow needs: always, or only for these business types, this chosen channel (question 6) or these card processors (question 9).
type PartUse = { part: PartKey; types?: readonly BusinessType[]; channel?: MessageChannel; cards?: readonly CardChoice[] };
// README §2.2-2.3: S from a template, H a custom build (`h_for`: H for these business types); building blocks P1-P33.
type Ref = { role: RoleKey; tier: "S" | "H"; h_for?: readonly BusinessType[]; blocks: readonly `P${number}`[]; parts: readonly PartUse[]; name: string; line: string };
const always = (...parts: PartKey[]): PartUse[] => parts.map((part) => ({ part }));

// The 25 names and lines exactly as Renan approved them (§24 item 2, EN564). FD-1's parts in braces print only for the channels the owner
// chose, in MESSAGE_CHANNELS order (refLine).
const refs = {
  "FD-1": {
    role: "front_desk", tier: "H", blocks: ["P1", "P2"],
    parts: [{ part: "B3", channel: "email" }, { part: "B4", channel: "web_chat" }, { part: "B5", channel: "social" }],
    name: "Inbox with suggested replies",
    line: "Texts, calls and voicemails{, emails}{, website chats}{ and social media messages} in one thread per customer, with replies drafted for you to send; money questions and anyone who asks for a person go to your team.",
  },
  "FD-2": {
    role: "front_desk", tier: "S", blocks: ["P3"], parts: [], name: "Missed-call text-back",
    line: "A caller you miss gets a text from your business, and your team gets a call-back task.",
  },
  "FD-3": {
    role: "front_desk", tier: "H", blocks: ["P4"], parts: always("B6"), name: "New-lead reply and forms",
    line: "A lead from your website or the request forms we build for you gets a text and an email reply, your team gets an alert and a call task, and the follow-ups stop once they reply or book.",
  },
  "FD-4": {
    role: "front_desk", tier: "S", blocks: ["P5"], parts: [{ part: "B7", types: ["appointment", "membership"] }], name: "Online booking and reminders",
    line: "Customers book on your booking page and get a confirmation and reminders 3 days, 1 day and 2 hours before, with links to reschedule or cancel.",
  },
  "FD-5": {
    role: "front_desk", tier: "S", blocks: ["P6"], parts: [], name: "Missed-visit rebook",
    line: "When a visit is missed, the customer gets a text an hour later, then an email and a rebook link, with call tasks for your team.",
  },
  "FD-6": {
    role: "front_desk", tier: "H", blocks: ["P7"], parts: always("B1", "B2"), name: "Receptionist, day and night",
    line: "Answers your calls by voice, day and night: books visits, takes messages and puts urgent calls through to your team, with a short written summary of each call.",
  },
  "SA-2": {
    role: "sales_assistant", tier: "S", blocks: ["P9"], parts: [], name: "Estimate follow-up",
    line: "After you send a quote or estimate, the customer gets email and text reminders, and your team gets a call task the day after they open it.",
  },
  "SA-5": {
    role: "sales_assistant", tier: "S", h_for: ["hospitality_retail"], blocks: ["P12", "P13", "P15", "P17"],
    parts: [{ part: "B18", types: ["hospitality_retail"] }, { part: "B9", types: ["hospitality_retail"] }], name: "Win-back",
    line: "Past customers and lost quotes get a check-in from you in your words, then a call task for your team.",
  },
  "BC-1": {
    role: "billing_clerk", tier: "S", blocks: ["P18", "P19"], parts: [{ part: "B19", cards: ["square", "paypal", "nmi"] }], name: "Invoice or deposit with a pay link",
    line: "Customers get the invoice or deposit request with a pay link by email, then reminders, and your team gets a task if it stays unpaid.",
  },
  "BC-2": {
    role: "billing_clerk", tier: "S", blocks: ["P20", "P21"], parts: [], name: "Due-date reminders",
    line: "An email 3 days before an invoice is due and on the day it is due.",
  },
  "BC-3": {
    role: "billing_clerk", tier: "S", blocks: ["P20"], parts: [], name: "Past-due chaser",
    line: "Past-due invoices get texts on day 0, 6 and 13, then a call task and an alert at 30 days.",
  },
  "BC-5": {
    role: "billing_clerk", tier: "S", blocks: ["P18", "P19", "P22"], parts: [], name: "Pay link when the work is done",
    line: "When work is marked done, the customer gets the invoice and a pay link, then reminders.",
  },
  "OM-1": {
    role: "office_manager", tier: "S", blocks: ["P24"], parts: [], name: "Task list and daily summary",
    line: "Follow-ups land as tasks with a due time for the person you choose, and owners get one email each morning with what happened.",
  },
  "OM-4": {
    role: "office_manager", tier: "S", blocks: ["P27"], parts: [], name: "Review requests",
    line: "After a job or visit is paid, the customer is asked once for a review by text, then by email if they have not left one.",
  },
  "OM-5": {
    role: "office_manager", tier: "S", blocks: ["P28"], parts: [], name: "Review replies and low-star alerts",
    line: "A reply to each new review on your business listing is drafted for you, a person approves it before it posts, and reviews of 3 stars or fewer alert your team.",
  },
  "AC-1": {
    role: "accountant", tier: "H", blocks: [], parts: always("B11", "B12", "B14", "B8"), name: "Card spend matched to receipts",
    line: "Receipts your team sends in are read and matched to card spend, and missing receipts are asked for each week.",
  },
  "AC-2": {
    role: "accountant", tier: "H", blocks: [], parts: always("B11", "B12", "B13"), name: "Supplier invoices read and coded",
    line: "Supplier invoices are read, coded to the account you choose and sent to the right person to approve before anything goes into your books.",
  },
  "AC-3": {
    role: "accountant", tier: "H", blocks: [], parts: always("B11", "B14"), name: "Customer payments matched",
    line: "Payments from customers are matched to the right invoice; anything that does not match goes on a list for your bookkeeper.",
  },
  "AC-4": {
    role: "accountant", tier: "H", blocks: [], parts: always("B11", "B12", "B14"), name: "Supplier statements checked",
    line: "Each supplier's statement is checked against your books, with a list of differences.",
  },
  "AC-5": {
    role: "accountant", tier: "H", blocks: [], parts: always("B11", "B14"), name: "Weekly bank match",
    line: "Every week, bank lines are matched to your books, and what is left is listed for a person to clear.",
  },
  "FA-1": {
    role: "finance_agent", tier: "H", blocks: [], parts: always("B11", "B15", "B10"), name: "Monday cash summary",
    line: "Every Monday, one email: cash in each account and money due in and out over the next two weeks.",
  },
  "FA-2": {
    role: "finance_agent", tier: "H", blocks: [], parts: always("B11", "B15"), name: "Spend against budget per job",
    line: "Each job or project gets a budget; each week you see spend against it, with an alert when it passes the share you set.",
  },
  "FA-3": {
    role: "finance_agent", tier: "H", blocks: [], parts: always("B11", "B15"), name: "Monthly and quarterly reports",
    line: "Profit and loss, balance sheet and cash flow in plain words each month and quarter.",
  },
  "PM-1": {
    role: "property_manager", tier: "H", blocks: ["P1", "P32"], parts: always("B10", "B8"), name: "Resident requests sorted",
    line: "Every resident message is sorted (repair, payment, noise, other) onto the right unit, and urgent repair words alert the person on call.",
  },
  "PM-2": {
    role: "property_manager", tier: "H", blocks: ["P8", "P11"], parts: always("B20", "B10"), name: "Maintenance jobs tracked to fixed",
    line: "Each repair becomes a job with its unit, vendor, hours and cost; the resident gets a short update at each step.",
  },
} as const satisfies Record<string, Ref>;
export type RefKey = keyof typeof refs;
export const REFS: Readonly<Record<RefKey, Ref>> = refs;

/**
 * A workflow's line; FD-1's names only the channels chosen (texts and calls always). The chosen parts' approved words join as a list:
 * ", " between them and " and " before the last, so "…voicemails and emails" reads as the approved "…voicemails and social media messages".
 */
export function refLine(ref: RefKey, channels: readonly MessageChannel[] = []): string {
  const chosen = MESSAGE_CHANNELS.filter((c) => channels.includes(c));
  let i = 0;
  return REFS[ref].line.replace(/\{(?:, | and )([^}]*)\}/g, (_, words: string) => {
    const channel = MESSAGE_CHANNELS[i++]!;
    return chosen.includes(channel) ? `${channel === chosen.at(-1) ? " and " : ", "}${words}` : "";
  });
}

export const TASK_KEYS = ["answering", "call_backs", "messages", "new_leads", "scheduling", "quotes", "billing", "reviews", "repeat", "admin",
  "bookkeeping", "money_reports", "residents"] as const;
export type TaskKey = (typeof TASK_KEYS)[number];
// §8.1: the owner-facing label, the workflows, whether its workflows text customers, its goal tags [A], and `only` the one business type
// that may tick it.
type Task = { label: string; refs: readonly RefKey[]; texts: boolean; goals: readonly Goal[]; only?: BusinessType };
export const TASKS: Readonly<Record<TaskKey, Task>> = {
  answering: { label: "Answering calls and taking messages", refs: ["FD-6"], texts: true, goals: ["time", "money"] },
  call_backs: { label: "Calling back missed calls", refs: ["FD-2"], texts: true, goals: ["money"] },
  messages: { label: "Replying to customer messages", refs: ["FD-1"], texts: true, goals: ["time"] },
  new_leads: { label: "Getting back to new leads and web requests", refs: ["FD-3"], texts: true, goals: ["money"] },
  scheduling: { label: "Booking, confirming and rescheduling visits", refs: ["FD-4", "FD-5"], texts: true, goals: ["time", "save"] },
  quotes: { label: "Following up on quotes and estimates", refs: ["SA-2"], texts: true, goals: ["money"] },
  billing: { label: "Sending invoices and chasing payments", refs: ["BC-1", "BC-2", "BC-3", "BC-5"], texts: true, goals: ["money", "save"] },
  reviews: { label: "Asking for reviews and replying to them", refs: ["OM-4", "OM-5"], texts: true, goals: ["money"] },
  repeat: { label: "Bringing back past customers", refs: ["SA-5"], texts: true, goals: ["money"] },
  admin: { label: "Task lists and the daily summary", refs: ["OM-1"], texts: false, goals: ["time"] },
  bookkeeping: { label: "Bookkeeping: receipts, supplier bills, matching payments", refs: ["AC-1", "AC-2", "AC-3", "AC-4", "AC-5"], texts: false, goals: ["save"] },
  money_reports: { label: "Cash, budget and monthly numbers", refs: ["FA-1", "FA-2", "FA-3"], texts: false, goals: ["save"] },
  residents: { label: "Tenant requests and maintenance jobs", refs: ["PM-1", "PM-2"], texts: true, goals: ["time"], only: "property" },
};

/** §6.1: the two ticks needed to finish (who and when are stored by AR-1's definer). */
export const CONFIRMATIONS = {
  owner_agreed: "The owner agreed to answer these questions and knows the answers stay with this audit.",
  not_health: "This business is not a doctor, dentist, therapist or other health provider.",
} as const;

/** §6.2, as staff read them, in order. `if_tasks`: asked only when one of these is ticked; `hours` is asked once per ticked task. */
export const QUESTIONS: readonly { key: string; text: string; required?: true; if_tasks?: readonly TaskKey[]; if_no_industry?: true }[] = [
  { key: "how", text: "How are we talking?", required: true },
  { key: "business_type", text: "Which of these fits best?", required: true, if_no_industry: true },
  { key: "office_hours_week", text: "In a normal week, how many hours do you and your team spend on office work in total: phones, messages, scheduling, billing, paperwork?", required: true },
  { key: "wage", text: "What do you pay an hour for office work, on average? Leave it blank if you'd rather not say." },
  { key: "tasks", text: "Which of these take your team's time?", required: true },
  { key: "hours", text: "About how many hours a week?", required: true },
  { key: "first_task", text: "Which of these would you hand off first?" },
  { key: "message_channels", text: "Which messages should we answer for you?", if_tasks: ["messages"] },
  { key: "business_line", text: "Do customers call a business number or a personal cell?" },
  { key: "customer_records", text: "Where do customer details live?" },
  { key: "card_payments", text: "Which card processor do you use?", if_tasks: ["billing"] },
  { key: "accounting", text: "Where are your books kept?", if_tasks: ["bookkeeping", "money_reports"] },
  { key: "list_export", text: "Could you export your customer list with phones and emails?" },
  { key: "marketing_consent", text: "Do you know which customers agreed to marketing emails or texts?", if_tasks: ["repeat"] },
  { key: "price_list", text: "Are your services and prices written down?", if_tasks: ["answering", "messages"] },
  { key: "review_link", text: "Do you have the link customers use to review you on Google?", if_tasks: ["reviews"] },
  { key: "handover_person", text: "During open hours, can someone take a call or message handed to them?", if_tasks: ["answering", "call_backs", "messages", "new_leads"] },
  { key: "approver", text: "Who would approve payments and entries in your books?", if_tasks: ["bookkeeping", "residents"] },
  { key: "accountant", text: "Do you have an accountant or bookkeeper who could check the setup?", if_tasks: ["bookkeeping", "money_reports"] },
  { key: "kickoff", text: "Could you or a manager give us two hours in the next 30 days to set up and test?" },
  { key: "goal", text: "Which matters most right now?", required: true },
];

/** §6.2's bounds: total office hours, the wage to the nearest 50 cents, and each task's hours in half hours. */
export const BOUNDS = { office_hours_week: [1, 400], wage: [1, 500], hours: [0.5, 80] } as const;

// §14.1 (2.1 I3), the same rule as AR-1's definer and table check: at most 60 keys of ^[a-z_]{1,40}$, each value a number from 0 to 500
// in steps of 0.5, a token of the same pattern or an array of at most 14 tokens, the whole at most 4,000 bytes as jsonb text.
const TOKEN = /^[a-z_]{1,40}$/;
const token = z.string().regex(TOKEN);
// The bytes Postgres stores for answers::text: jsonb writes ", " and ": "; keys and tokens need no escaping, numbers print as sent.
const jsonbText = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(jsonbText).join(", ")}]`
  : v !== null && typeof v === "object" ? `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${jsonbText(x)}`).join(", ")}}`
  : JSON.stringify(v);
export const answersShape = z
  // a half exactly, as the SQL's value * 2 = trunc(value * 2): doubling is exact, and zod's multipleOf passes a hair off (22.500000000000004)
  .record(z.string().regex(TOKEN), z.union([z.number().min(0).max(500).refine((n) => Number.isInteger(n * 2), "Use whole or half numbers."), token, z.array(token).max(14)]))
  .refine((a) => Object.keys(a).length <= 60, "At most 60 answers.")
  .refine((a) => new TextEncoder().encode(jsonbText(a)).length <= 4000, "The answers are too long.");

const choice = <K extends string>(labels: Readonly<Record<K, string>>) => z.enum(Object.keys(labels) as [K, ...K[]]);
const many = <T extends z.ZodType>(item: T) => z.array(item).refine((list) => new Set(list).size === list.length, "Each choice once.");
const range = ([min, max]: readonly [number, number]) => z.number().min(min).max(max);
const hours = Object.fromEntries(TASK_KEYS.map((t) => [`hours_${t}`, range(BOUNDS.hours).optional()])) as Record<`hours_${TaskKey}`, z.ZodOptional<z.ZodNumber>>;

const answersObject = z
  .object({
    office_hours_week: range(BOUNDS.office_hours_week),
    wage: range(BOUNDS.wage),
    tasks: many(z.enum(TASK_KEYS)),
    ...hours,
    first_task: z.enum(TASK_KEYS),
    message_channels: many(z.enum(MESSAGE_CHANNELS)),
    business_line: choice(CHOICES.business_line),
    customer_records: choice(CHOICES.customer_records),
    card_payments: choice(CHOICES.card_payments),
    accounting: choice(CHOICES.accounting),
    list_export: choice(CHOICES.list_export),
    marketing_consent: choice(CHOICES.marketing_consent),
    price_list: choice(CHOICES.price_list),
    review_link: choice(CHOICES.review_link),
    handover_person: choice(CHOICES.handover_person),
    approver: choice(CHOICES.approver),
    accountant: choice(CHOICES.accountant),
    kickoff: choice(CHOICES.kickoff),
    goal: choice(CHOICES.goal),
  })
  .partial();
/** Every key an interview may store, in question order (C359: the save will refuse any other). */
export const ANSWER_KEYS = Object.keys(answersObject.shape) as (keyof typeof answersObject.shape)[];

// Both: the shape first, then each question's own bound and choices; a wrong form or value is refused.
/** Saving (the action, Save draft): also refuses a key no question asks (§19, C359). The action sends the parsed output to the definer. */
export const answersSaveSchema = answersShape.pipe(answersObject.strict());
/** Reading a stored row (the report): drops a key of the right form that no question asks, never trusting the row (§14.1). */
export const answersReadSchema = answersShape.pipe(answersObject);
export type InterviewAnswers = z.infer<typeof answersReadSchema>;

/** Save and finish (§6.2), on the save schema: the total hours, at least one task with its hours, and the goal; the task handed off first is a ticked one. */
export const answersFinishSchema = (businessType: BusinessType | null) =>
  answersSaveSchema.superRefine((a, ctx) => {
    const need = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if (a.office_hours_week === undefined) need("office_hours_week", "Enter the total office hours in a normal week.");
    if (!a.tasks?.length) need("tasks", "Tick at least one task that takes the team's time.");
    for (const t of a.tasks ?? []) {
      if (a[`hours_${t}`] === undefined) need(`hours_${t}`, `Enter the hours a week for: ${TASKS[t].label}.`);
      const only = TASKS[t].only;
      if (only && only !== businessType) need("tasks", `Only for ${CHOICES.business_type[only].toLowerCase()}: ${TASKS[t].label}.`);
    }
    if (a.first_task !== undefined && !a.tasks?.includes(a.first_task)) need("first_task", "Choose the task to hand off first from the ticked tasks.");
    if (a.goal === undefined) need("goal", "Choose what matters most right now.");
  });

// §11: on top of claimProblems ("AI", "CRM", "chatbot", "guarantee" ...) and vendorProblem, no word starting fund, loan, lend or credit,
// and no product the owner may have chosen. "Google" passes: a source the audit names (audit Decision 3). Read after normalise (folded,
// lower case), so a fullwidth letter or a hidden space cannot slip a word through.
// ponytail: whole labels only ("QuickBooks Online", not "QuickBooks"), and "square" refuses the plain word too; no template inserts a label,
// so this is a backstop. Upgrade path: a word list per product if a template ever names tools.
const STEMS = /(?<![\p{L}\p{N}])(?:fund|loan|lend|credit)\p{L}*/gu;
const NAMES = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${CHOICE_NAMES.map((n) => n.toLowerCase().replace(/[.]/g, "\\.").replace(/ /g, "\\s+")).join("|")})(?![\\p{L}\\p{N}])`,
  "gu",
);

/** One plain message per problem in a sentence a prospect reads; [] when it is clean. */
export function readinessWordProblems(text: string): string[] {
  const lower = normalise(text);
  return [
    ...claimProblems(text),
    ...(vendorProblem(text) ? ["names a software vendor. Name only the business."] : []),
    ...[...lower.matchAll(STEMS)].map((m) => `"${m[0]}" is a money word the plan never uses. Remove it.`),
    ...[...lower.matchAll(NAMES)].map((m) => `"${m[0]}" names a product. Say "your card processor" or "your accounting software".`),
  ];
}
