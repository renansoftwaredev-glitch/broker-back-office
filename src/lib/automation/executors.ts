// The outside steps that send no customer message (webhooks, payments, calendar events, staff notices): one executor per action kind,
// called between engine_begin and engine_finish (step.ts), which handle the lost-outcome table and the failure classes. Messages go
// through step.ts's own send path (the gate, the copy checks and the recipient the gate checked).
import "server-only";
import { appUrl } from "@/lib/app-url";
import { emailSenderFor } from "@/lib/connectors/email";
import { googleCalendar, writeBackOn } from "@/lib/connectors/google/calendar";
import { keepGoogleReply, postReply, replyProblem } from "@/lib/connectors/google/gbp";
import { stripeClient, stripeFailure } from "@/lib/connectors/stripe/client";
import { sendWebhook } from "@/lib/connectors/webhooks/send";
import type { Json } from "@/lib/database.types";
import { formatCount } from "@/lib/format";
import { stripSensitive } from "@/lib/funding/sensitive";
import { formatMoney } from "@/lib/money";
import { CAPABILITIES, isPaymentProvider } from "@/lib/payments/capabilities";
import { DEFAULT_DEPOSIT_BP, depositCents } from "@/lib/payments/deposit-caps";
import { type PayContext, paymentProvider, paymentRegistry } from "@/lib/payments/provider";
import { type PayAmount, percentOf } from "@/lib/payments/spec";
import { cancelAtProvider, replacedPlan, SUBSCRIPTION_COLUMNS, type SubscriptionRow } from "@/lib/payments/subscriptions";
import { newLinkToken } from "@/lib/proposals/token";
import { type CheckedBox, templateBoxProblem } from "@/lib/signing/boxes";
import { missingPrefill, prefillValues } from "@/lib/signing/fields";
import { businessEmail, emailTurn, sendSigningRequest } from "@/lib/signing/mail";
import { localDate } from "@/lib/time";
import { appointmentOpen, loadAppointment, loadInvoice, loadInvoiceById } from "./conditions";
import { contentCheck } from "./content";
import type { WorkflowNode } from "./definition";
import { DbError, ProviderError } from "./errors";
import { connectionProviders } from "./needs";
import { redact } from "./redact";
import { placeholderContext, type StepContext } from "./step";

export type ActionNode = Extract<WorkflowNode, { type: "action" }>;

// What engine_begin was given and answered for the step: `send`, the email it recorded (a staff notice's, or null), and `to`, the
// addresses it checked. `connection`: the connection that email goes through (a failure marks it). The executor sets `sent` the moment
// something has left: an at-most-once step is never repeated after that (carry 2), so any failure that follows is "unknown". `note`: why
// the step's email was left out (a code with words in REASON_TEXT, Task 23), for the run log of a step done with nothing sent.
export type ExecutorStep = { send: Json | null; to: Json | null; sent: boolean; connection?: string; note?: string };

// `code`: a done step's note for the run log (a code with words in REASON_TEXT), such as ALREADY_IN_CALENDAR.
// `node.params` are the action's parsed params. `key` is the step key, `${run.id}:${node.id}:${run.visit_no}`: the same on every attempt of
// one step, so a resend carries the same id (same_id_resend) or idempotency key (idempotent_key). Throws ProviderError on failure.
export type Executor = (
  ctx: StepContext,
  node: ActionNode,
  key: string,
  step: ExecutorStep,
) => Promise<{ status: "done"; providerRef?: string; vars?: Record<string, string>; code?: string; end?: true }>; // end: the run is complete (Task 35 review I-1)

// ---------------------------------------------------------------- "Notify the team" (Task 21, Task 82)

type NoticeTo = "owners_and_admins" | "assigned" | { user_id: string };
type Notice = { to: NoticeTo; channels: ("task" | "email" | "in_app")[]; message?: string };
const noticeOf = (node: ActionNode) => node.params as Notice;

// The owners and admins of the client's agency (engine_owners_and_admins: none for a client in Deleted).
async function ownersAndAdmins(ctx: StepContext): Promise<string[]> {
  const { data, error } = await ctx.db.rpc("engine_owners_and_admins", {});
  if (error) throw new DbError("read the owners and admins", error.code);
  return (data as string[] | null) ?? [];
}

// Who the step tells: `users`, and `assignee`, the one person its task is for (none: the owners and admins). The assigned person is the
// deal's owner for a deal, else the contact's owner, while they reach the client (engine_assigned_member); with nobody, the owners and
// admins, and `note` ASSIGNED_NONE says so in the run log (Task 82).
async function noticeUsers(ctx: StepContext, to: NoticeTo): Promise<{ users: string[]; assignee: string | null; note?: string }> {
  if (to === "owners_and_admins") return { users: await ownersAndAdmins(ctx), assignee: null };
  if (to !== "assigned") return { users: [to.user_id], assignee: to.user_id };
  const deal = ctx.run.subject_type === "opportunity" ? ctx.run.subject_id : null;
  const { data, error } = await ctx.db.rpc("engine_assigned_member", {
    p_contact_id: ctx.run.contact_id as number, // null for a run with no contact: nobody (the generated types call it a number)
    p_opportunity_id: deal as number,
  });
  if (error) throw new DbError("read the assigned person", error.code);
  if (data) return { users: [data], assignee: data };
  return { users: await ownersAndAdmins(ctx), assignee: null, note: "ASSIGNED_NONE" };
}

async function workflowName(ctx: StepContext): Promise<string> {
  const { data, error } = await ctx.db.select("workflows", "name").eq("id", ctx.run.workflow_id).maybeSingle();
  if (error) throw new DbError("read the workflow's name", error.code);
  const name = (data as { name: string } | null)?.name ?? "";
  return name.length > 80 ? `${name.slice(0, 80)}…` : name;
}

// Where the notice points: the run's contact, else its deal, else the workflow's run log. A page of the app, never contact data.
function noticePath({ run }: StepContext): string {
  if (run.contact_id !== null) return `/clients/${run.client_id}/contacts/${run.contact_id}`;
  if (run.subject_type === "opportunity") return `/clients/${run.client_id}/opportunities/${run.subject_id}`;
  return `/clients/${run.client_id}/workflows/${run.workflow_id}/runs`;
}

// The notice's email for engine_begin (purpose internal: no consent gate, no quiet hours, no send lock; members who reach the client
// only, at the addresses engine_begin reads): to the people the step tells, through the client's own email sender, in Task 21's words. No
// email way ticked, or no sender: no email. `code`: the step fails before anything begins. `note`: why there is no email (Task 23).
export type Prepared = { send: null; note?: string } | { send: Json; provider: string; connection: string } | { code: string };
async function noticeEmail(ctx: StepContext, node: ActionNode): Promise<Prepared> {
  const notice = noticeOf(node);
  if (!notice.channels.includes("email") || !(ctx.providers.email ?? emailSenderFor(ctx.db, ctx.client.settings))) return { send: null };
  const { users } = await noticeUsers(ctx, notice.to);
  if (users.length === 0) return { send: null };
  const name = await workflowName(ctx);
  let link: string;
  try {
    link = appUrl(noticePath(ctx));
  } catch {
    return { code: "APP_URL_MISSING" };
  }
  return {
    provider: ctx.client.settings?.email_provider ?? "email",
    connection: connectionProviders(["email_provider"], ctx.client.settings)[0]!,
    send: {
      channel: "email",
      purpose: "internal",
      to_user_ids: users,
      subject: `Notice from the workflow "${name}"`,
      body: `The workflow "${name}" for ${ctx.client.name} asks the team to follow up.${notice.channels.includes("task") ? " A task was added for it." : ""}

Open it: ${link}
`,
    },
  };
}

// The task (made once per step key, for the one person it names), then an alert in the app for each person (notification_add: once per
// step key and person, the same text from the same workflow within 10 minutes counted into one), then one email per address engine_begin
// checked. Their words: the step's message, else Task 21's. A failure before the first email left retries; after it, the step is unknown
// and nothing is sent again (carry 2). `code`: ASSIGNED_NONE when the owners and admins were told for nobody assigned.
const internalNotice: Executor = async (ctx, node, key, step) => {
  const notice = noticeOf(node);
  const { users, assignee, note } = await noticeUsers(ctx, notice.to);
  const name = await workflowName(ctx);
  // the message as the task and the alert keep it: no SSN, card number or link token (a {{review.link}} included), Task 5's rules
  const words = (redact(notice.message ?? "") as string).trim();
  if (notice.channels.includes("task")) {
    const { error } = await ctx.db.upsert(
      "tasks",
      {
        contact_id: ctx.run.contact_id,
        opportunity_id: ctx.run.subject_type === "opportunity" ? ctx.run.subject_id : null,
        title: (words || stripSensitive(`Follow up: the workflow "${name}" asked the team`).text).slice(0, 200),
        due_at: new Date(ctx.now).toISOString(),
        assignee_user_id: assignee,
        engine_key: `notice:${key}`,
      },
      { onConflict: "client_id,engine_key", ignoreDuplicates: true },
    );
    if (error) throw new DbError("make the notice's task", error.code);
  }
  if (notice.channels.includes("in_app")) {
    const text = words || `The workflow "${name}" asks you to follow up.`;
    for (const user of users.slice(0, 50)) {
      const { error } = await ctx.db.rpc("notification_add", { p_user_id: user, p_text: text, p_link: noticePath(ctx), p_engine_key: `alert:${key}:${user}`, p_workflow_id: ctx.run.workflow_id });
      if (error) throw new DbError("add the alert in the app", error.code);
    }
  }
  const out = await sendToTeam(ctx, step);
  return note && !out.code ? { ...out, code: note } : out;
};

// One email per address engine_begin checked, through the client's own sender; `sent` once the first is accepted (carry 2). With no email
// prepared: done, with the reason it was left out when there is one.
async function sendToTeam(ctx: StepContext, step: ExecutorStep): ReturnType<Executor> {
  const email = step.send as { subject?: unknown; body?: unknown } | null;
  const sender = ctx.providers.email ?? emailSenderFor(ctx.db, ctx.client.settings);
  const addresses = Array.isArray(step.to) ? step.to.filter((address): address is string => typeof address === "string") : [];
  if (!email || !sender) return { status: "done", ...(step.note && { code: step.note }) };
  let first: string | undefined;
  for (const address of addresses) {
    const { providerId } = await sender.send({ clientId: ctx.run.client_id, to: address, subject: String(email.subject ?? ""), body: String(email.body ?? "") });
    first ??= providerId;
    step.sent = true;
  }
  return { status: "done", ...(first && { providerRef: first }) };
}

// ---------------------------------------------------------------- "Send the daily summary" (Task 23)

export type Digest = { new_leads: number; deals_won: number; won_cents: number; tasks_due: number; tasks_overdue: number; collected_cents: number; replies_waiting: number };
const count = (n: number, one: string, many: string) => `${formatCount(n)} ${n === 1 ? one : many}`;

/** The summary (mode A): client_daily_digest's numbers and nothing else, one line each, in plain words (Task 101: what the owner acts on,
 *  research 1.12 and 4.5 [A]). `money`: the amounts, left out for a funding or credit-repair client, whose money only the money grant reads
 *  (EN10): the stored copy of a team email is read by every member. */
export const digestSentence = (d: Digest, money = true): string =>
  [
    `Yesterday: ${count(d.new_leads, "new lead", "new leads")}, ${count(d.deals_won, "deal", "deals")} won${money ? ` (${formatMoney(d.won_cents)})` : ""}` +
      `${money ? `, ${formatMoney(d.collected_cents)} came in` : ""}.`,
    `Waiting for an answer: ${count(d.replies_waiting, "reply", "replies")}.`,
    `Today: ${count(d.tasks_due, "task", "tasks")} due, ${formatCount(d.tasks_overdue)} overdue.`,
  ].join("\n");
const nothing = (d: Digest) => d.new_leads + d.deals_won + d.won_cents + d.tasks_due + d.tasks_overdue + d.collected_cents + d.replies_waiting === 0;

// The summary's email for engine_begin, as a staff notice's (purpose internal: no consent gate, no quiet hours, never held by the sending
// hours): to the owners and admins, through the client's own sender, about the client's local day. Nothing is sent with no sender
// (NO_EMAIL_SENDER) or, when the step skips those, on a day with nothing to report (DIGEST_EMPTY); a client in Deleted has no numbers.
async function digestEmail(ctx: StepContext, node: ActionNode): Promise<Prepared> {
  if (!(ctx.providers.email ?? emailSenderFor(ctx.db, ctx.client.settings))) return { send: null, note: "NO_EMAIL_SENDER" };
  const { data, error } = await ctx.db.rpc("client_daily_digest", { p_day: localDate(new Date(ctx.now), ctx.client.timezone) });
  if (error) throw new DbError("read the daily summary", error.code);
  const digest = (data as Digest[] | null)?.[0];
  if (!digest) return { send: null };
  if ((node.params as { skip_if_empty: boolean }).skip_if_empty && nothing(digest)) return { send: null, note: "DIGEST_EMPTY" };
  const users = await ownersAndAdmins(ctx);
  if (users.length === 0) return { send: null };
  return {
    provider: ctx.client.settings?.email_provider ?? "email",
    connection: connectionProviders(["email_provider"], ctx.client.settings)[0]!,
    send: { channel: "email", purpose: "internal", to_user_ids: users, subject: `Daily summary for ${ctx.client.name}`, body: digestSentence(digest, !ctx.statusOnly) },
  };
}

const digestSend: Executor = async (ctx, _node, _key, step) => sendToTeam(ctx, step);

// ---------------------------------------------------------------- "Create a calendar event" (Task 22)

// The run's appointment as an event in the client's calendar (Google Calendar: the one built), its contact as the guest with no invite
// email (EN106). At most once: the event's id is made from the ids (EN105), so a person's retry after an unknown outcome finds the event
// instead of adding a second. A failure names the Google connection, so a reconnect wakes a step held for it. Review I2: an appointment
// that came from Google Calendar (re-review N3: that source only; a booking tool's still gets its event) is in that calendar already, so
// the step is done with nothing added and the run log says so; a cancelled or finished one gets no event (APPOINTMENT_CLOSED, permanent).
// Task R5b-4 fix round 1 (concern 1, EN433): while the client's bookings go to Google Calendar (write-back), the app's own booking is
// written there already, so the step adds nothing (a second event) and the run log says so (BOOKINGS_IN_CALENDAR).
const createEvent: Executor = async (ctx, _node, _key, step) => {
  step.connection = "google";
  const appointment = await loadAppointment(ctx.db, ctx.run, ctx.now);
  if (!appointment) throw new ProviderError("NO_APPOINTMENT", 400, false, null);
  if (!appointmentOpen(appointment)) throw new ProviderError("APPOINTMENT_CLOSED", 400, false, null);
  if (appointment.source === "google") return { status: "done", code: "ALREADY_IN_CALENDAR", ...(appointment.external_id && { providerRef: appointment.external_id }) };
  if (appointment.source === "manual" && !ctx.demo && (await writeBackOn(ctx.db))) return { status: "done", code: "BOOKINGS_IN_CALENDAR" };
  const { data, error } = await ctx.db.select("contacts", "email").eq("id", appointment.contact_id).maybeSingle();
  if (error) throw new DbError("read the guest's address", error.code);
  const attendeeEmail = (data as { email: string | null } | null)?.email?.trim() || null;
  const calendar = ctx.providers.calendar ?? googleCalendar(ctx.db);
  const { providerId } = await calendar.createEvent({
    clientId: ctx.run.client_id,
    appointmentId: appointment.id,
    title: appointment.title,
    startsAt: appointment.starts_at,
    endsAt: appointment.ends_at,
    attendeeEmail,
  });
  return { status: "done", providerRef: providerId };
};

// ---------------------------------------------------------------- "Post a reply to the review" (Task 31)

// The review that started the run ({{event.review_id}}), answered with the step's words on Google. Only while the client's owner lets
// workflows post replies (EN171); with the switch off the step is skipped with REVIEW_CONSENT and the run goes on. The review is the run's
// subject (Task 31b); a run from before that names it in {{event.review_id}}. A review purged since the run started (30 days, EN172) skips
// the step (REVIEW_GONE). A review that already has a reply, here or on Google, is left as it is (ALREADY_REPLIED; Google's is stored, M5,
// and a failure to store it is logged: nothing was posted). At most once: postReply settles a lost answer itself; once Google took the
// reply, a failure to save it here is unknown, never posted again.
const gbpReply: Executor = async (ctx, node, _key, step) => {
  step.connection = "google";
  const { data: setting, error: settingError } = await ctx.db.select("review_settings", "auto_reply").maybeSingle();
  if (settingError) throw new DbError("read the review reply switch", settingError.code);
  if ((setting as { auto_reply: boolean } | null)?.auto_reply !== true) return { status: "done", code: "REVIEW_CONSENT" };
  const vars = typeof ctx.run.vars === "object" && ctx.run.vars !== null && !Array.isArray(ctx.run.vars) ? ctx.run.vars : {};
  const id = ctx.run.subject_type === "review" ? ctx.run.subject_id : Number(vars.review_id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new ProviderError("NO_REVIEW", 400, false, null);
  const { data, error } = await ctx.db.select("reviews", "id, review_ref, reply_text").eq("id", id).maybeSingle();
  if (error) throw new DbError("read the review", error.code);
  const review = data as { id: number; review_ref: string; reply_text: string | null } | null;
  if (!review) {
    if (ctx.run.subject_type === "review") return { status: "done", code: "REVIEW_GONE" };
    throw new ProviderError("NO_REVIEW", 400, false, null);
  }
  if (review.reply_text) return { status: "done", code: "ALREADY_REPLIED" };
  const text = (node.params as { text: string }).text.trim();
  if (replyProblem(text)) throw new ProviderError("REPLY_INVALID", 400, false, null);
  // EN199 M3 (Task 33): the content gate on what goes on Google, an approved AI draft as typed by its approver too: no card number or SSN,
  // no promise of revenue
  const checked = contentCheck(text, { channel: "email", purpose: "transactional", firstSms: false, businessName: ctx.client.name });
  if (!checked.ok) throw new ProviderError(checked.code, 400, false, null);
  const outcome = await postReply(ctx.db, review.review_ref, text);
  if (!outcome.posted) {
    await keepGoogleReply(ctx.db, review.id, outcome.existing).catch((failure: unknown) => {
      if (!(failure instanceof DbError)) throw failure;
      console.error("gbp: a reply already on Google could not be saved", { code: failure.code, clientId: ctx.run.client_id, reviewId: review.id });
    });
    return { status: "done", code: "ALREADY_REPLIED" };
  }
  step.sent = true;
  const saved = await ctx.db.rpc("review_replied", { p_review_id: review.id, p_text: text, p_state: outcome.state as string, p_actor: null as unknown as string });
  if (saved.error) throw new DbError("save the reply", saved.error.code);
  return { status: "done", providerRef: review.review_ref };
};

// ---------------------------------------------------------------- "Send a document to sign" (Task 85b)

type SigningSend = { template_id: number; expires_in_days: number; remind_every_days: number };
const DAY_MS = 86_400_000;
// the database's refusals of the send, as the run log's codes (REASON_TEXT has words for each); all permanent: nothing was sent
const SIGNING_REFUSALS: Record<string, string> = { SG001: "SG001", SG002: "SG002", SG005: "SG005", SG010: "SG010", SG011: "SG011", SG012: "SIGNER_NOT_MEMBER" };
// fix round 1 (M3): the 22023 refusals of a send, by the database's own message, as codes with words
const SIGNING_22023: [RegExp, string][] = [
  [/template/, "TEMPLATE_GONE"],
  [/prefilled/, "MISSING_VALUE"],
  [/once/, "SIGNER_TWICE"],
  [/deal/, "DEAL_NOT_CONTACTS"],
  [/email address|signer needs a name/, "SIGNER_INVALID"],
];

// The template to the run's contact (its role "contact"), on the run's deal when it is a deal's run, through signing_send_from_template with
// the service role (scopedDb, review C2), the first signer's link made here (only the server sees a token). The database fills the fields'
// values from the record (fix round 1, I4); a required one with no value is named here first (MISSING_VALUE). Once the request exists the
// step is `sent`: at most once. The step key is the request's (M3): a step run again after a lost answer finds the request it made and sends
// nothing more (SIGNING_ALREADY_SENT; the tick retries an email that never went). The step's reminders are written to the request, then the
// request email goes to the first signer; a held or blocked email is retried by the tick (Task 84b), and its reason is the done step's note.
const signingSend: Executor = async (ctx, node, key, step) => {
  const params = node.params as SigningSend;
  if (ctx.run.contact_id === null) throw new ProviderError("NO_CONTACT", 400, false, null);
  const { data: made, error: madeError } = await ctx.db.select("signing_requests", "id").eq("engine_key", key).maybeSingle();
  if (madeError) throw new DbError("read the step's request", madeError.code);
  if (made) return { status: "done", providerRef: `signing:${(made as { id: number }).id}`, code: "SIGNING_ALREADY_SENT" };
  const deal = ctx.run.subject_type === "opportunity" ? ctx.run.subject_id : null;
  const { data: fieldData, error: fieldsError } = await ctx.db.select("signing_fields", "kind, page, w, h, label, options, prefill, required").eq("template_id", params.template_id);
  if (fieldsError) throw new DbError("read the template's fields", fieldsError.code);
  const fields = (fieldData ?? []) as (CheckedBox & { prefill: string | null; required: boolean })[];
  const placeholders = await placeholderContext(ctx, fields.flatMap((f) => (f.prefill ? [f.prefill] : [])));
  if (missingPrefill(fields, prefillValues(fields, placeholders)).length > 0) throw new ProviderError("MISSING_VALUE", 400, false, null);
  const sender = ctx.providers.email ?? (await businessEmail(ctx.db)).sender;
  if (!sender) throw new ProviderError("NO_EMAIL_SENDER", 400, false, null);
  // ES-2a fix round 2 (N3): the template's boxes against today's floors and options, as every member's send from it (boxes.ts): one saved
  // before them makes no new request, and the step fails saying to open the template and save it again
  const { data: template, error: templateError } = await ctx.db.select("signing_templates", "document_id").eq("id", params.template_id).maybeSingle();
  if (templateError) throw new DbError("read the template", templateError.code);
  if (template) {
    const problem = await templateBoxProblem(ctx.db, (template as { document_id: number }).document_id, fields).catch((caught: unknown) => {
      if ((caught as { code?: unknown }).code === "SG002") throw new ProviderError("TEMPLATE_GONE", 400, false, null);
      throw caught;
    });
    if (problem) throw new ProviderError("TEMPLATE_RESAVE", 400, false, null);
  }

  const { token, hash } = newLinkToken();
  // a minute over the chosen days, as a member's send
  const expiresAt = new Date(ctx.now + params.expires_in_days * DAY_MS + 60_000).toISOString();
  const { data: requestId, error } = await ctx.db.rpc("signing_send_from_template", {
    p_template_id: params.template_id,
    p_contact_id: ctx.run.contact_id,
    p_opportunity_id: deal as number, // null for a contact's run (the generated type cannot say a bigint argument may be null)
    p_token_hash: hash,
    p_expires_at: expiresAt,
    p_workflow_id: ctx.run.workflow_id,
    p_engine_key: key,
  });
  // EN155 N1: a racing repeat of this step reached the database after the first made the request; its new link was never stored
  if (error?.code === "SG013") {
    const { data: theirs, error: theirsError } = await ctx.db.select("signing_requests", "id").eq("engine_key", key).maybeSingle();
    if (theirsError || !theirs) throw new DbError("read the step's request", theirsError?.code);
    return { status: "done", providerRef: `signing:${(theirs as { id: number }).id}`, code: "SIGNING_ALREADY_SENT" };
  }
  if (error?.code && Object.hasOwn(SIGNING_REFUSALS, error.code)) throw new ProviderError(SIGNING_REFUSALS[error.code]!, 400, false, null);
  const refused = error?.code === "22023" ? SIGNING_22023.find(([words]) => words.test(error.message))?.[1] : undefined;
  if (refused) throw new ProviderError(refused, 400, false, null);
  if (error || requestId === null) throw new DbError("send the document", error?.code);
  step.sent = true; // the request exists: never again (carry 2)

  const { error: remindError } = await ctx.db.update("signing_requests", { remind_every_days: params.remind_every_days }).eq("id", requestId);
  if (remindError) throw new DbError("set the reminders", remindError.code);
  const { data: first, error: firstError } = await ctx.db.select("signing_signers", "id, name").eq("request_id", requestId).eq("position", 1).maybeSingle();
  if (firstError || !first) throw new DbError("read the first signer", firstError?.code);
  const signer = first as { id: number; name: string | null };
  const { data: title, error: titleError } = await ctx.db.select("signing_requests", "title").eq("id", requestId).maybeSingle();
  if (titleError || !title) throw new DbError("read the request", titleError?.code);
  const mail = await sendSigningRequest(
    ctx.db,
    { clientId: ctx.run.client_id, signerId: signer.id, token, title: (title as { title: string }).title, business: ctx.client.name, name: signer.name, expiresAt, timeZone: ctx.client.timezone },
    sender,
  );
  // Task ES-2b: a template whose first group has several signers: the others get theirs (a held or failed one goes again with the reminders
  // sweep, so the step is done either way)
  try {
    const client = { id: ctx.run.client_id, name: ctx.client.name, timezone: ctx.client.timezone };
    await emailTurn(ctx.db, { requestId, title: (title as { title: string }).title, client, except: [signer.id] }, sender);
  } catch (caught) {
    console.error("signing step: a first-group signer's email failed", { code: (caught as { code?: unknown })?.code ?? "UNEXPECTED" });
  }
  return { status: "done", providerRef: `signing:${requestId}`, ...(!mail.sent && mail.code && { code: mail.code }) };
};

// ---------------------------------------------------------------- payments (Task 24)

// The client's default provider (a test hands in its own registry): never a fallback to another provider. None the client may use now
// (its connection gone, Task 26) is CONNECTION_MISSING (Task 9). The step names the provider's connection, so a call it refuses for access
// (Stripe access removed) marks that connection and holds the step with CONNECTION_INVALID until the owner connects again.
async function payProvider(ctx: StepContext, step: ExecutorStep) {
  const provider = await (ctx.providers.payments ?? paymentRegistry).forClient(ctx.db, ctx.client.packKey);
  if (!provider) throw new ProviderError("CONNECTION_MISSING", 400, false, null);
  if (provider.key !== "manual") step.connection = provider.key;
  return provider;
}
const payContext = (ctx: StepContext): PayContext => ({ clientId: ctx.run.client_id, db: ctx.db });

// The run's deal: its subject, else its contact's most recently updated deal (EN71, as the branches read it).
async function runDeal(ctx: StepContext): Promise<{ id: number; value_cents: number | null } | null> {
  const { run } = ctx;
  if (run.subject_type !== "opportunity" && run.contact_id === null) return null;
  const query = ctx.db.select("opportunities", "id, value_cents");
  const { data, error } = await (run.subject_type === "opportunity"
    ? query.eq("id", run.subject_id).maybeSingle()
    : query.eq("contact_id", run.contact_id as number).order("updated_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle());
  if (error) throw new DbError("read the deal", error.code);
  return (data as { id: number; value_cents: number | null } | null) ?? null;
}

// "Create a payment link": a hosted link from the client's default provider for the deal's value, the run's invoice total or a fixed
// amount (staff-entered, never an AI's). EN7: a credit-repair client is billed only from a payable charge and none can be payable while
// credit repair is on hold, so no provider is called. The step key is the provider's idempotency key: a retry gets the same link. The link
// is kept as the client's invoice (an unlinked invoice it was made for takes it; otherwise a payment-link invoice of the run's contact and
// deal), so its payment finds the deal (payment_record). {{invoice.pay_link}} reads vars.pay_link (step.ts keeps none for a status-only
// client, EN10: the run's invoice still carries the link).
const createLink: Executor = async (ctx, node, key, step) => {
  if (ctx.client.packKey === "credit-repair") throw new ProviderError("CREDIT_REPAIR_CHARGE_ONLY", 400, false, null);
  const { amount, description } = node.params as { amount: PayAmount; description: string };
  let invoice = amount === "invoice_total" ? await loadInvoice(ctx.db, ctx.run) : null;
  // Task 36 review C-1: an estimate never takes money; its total is billed on the invoice its acceptance made (none yet: nothing to link)
  if (invoice?.kind === "estimate") {
    const { data, error } = await ctx.db.select("invoices", "id").eq("estimate_id", invoice.id).neq("status", "void").maybeSingle();
    if (error) throw new DbError("read the estimate's invoice", error.code);
    const made = data ? await loadInvoiceById(ctx.db, ctx.run.client_id, (data as { id: number }).id) : null;
    if (!made) throw new ProviderError("NO_INVOICE", 400, false, null);
    invoice = made;
  }
  // Task 36 re-review N-1: an invoice paid in parts takes no link for its whole total (each part has its own Pay button, and a payment on the
  // whole is refused); a draft made from an estimate is not sent yet (the page opens it, or the owners hold it for review), so the step waits
  if (invoice) {
    const [{ data: row, error }, { data: parts, error: partsError }] = await Promise.all([
      ctx.db.select("invoices", "split_plan, estimate_id, status").eq("id", invoice.id).maybeSingle(),
      ctx.db.select("invoices", "id").eq("installment_of", invoice.id).limit(1),
    ]);
    if (error || partsError) throw new DbError("read the invoice's plan", (error ?? partsError)!.code);
    const plan = row as { split_plan: unknown; estimate_id: number | null; status: string } | null;
    if (plan?.split_plan || (parts ?? []).length > 0) throw new ProviderError("INVOICE_IN_PARTS", 400, false, null);
    if (plan?.estimate_id && plan.status === "draft") throw new ProviderError("INVOICE_NOT_SENT", null, false, null);
  }
  // Task 36 re-review carry (Task 37): an invoice already hosted at a provider keeps its one pay page; no second link for the same money
  if (invoice?.hosted_url && invoice.provider_invoice_id) return { status: "done", providerRef: invoice.provider_invoice_id, vars: { pay_link: invoice.hosted_url } };
  const deal = amount === "invoice_total" ? null : await runDeal(ctx);
  // Task 35 review I-1: no deposit on a deal that already has money in (a paid invoice can be what won it), nor (Task 36) on one whose
  // accepted estimate made its invoice (that invoice bills the deposit the estimate named); the run ends here, said in words
  const isDeposit = amount === "deposit" || (typeof amount === "object" && "deal_percent_bp" in amount);
  if (isDeposit && deal) {
    const { data: paid, error } = await ctx.db.select("invoices", "id").eq("opportunity_id", deal.id).or("amount_paid_cents.gt.0,estimate_id.not.is.null").neq("status", "void").limit(1);
    if (error) throw new DbError("read the deal's invoices", error.code);
    if ((paid ?? []).length > 0) return { status: "done", code: "DEPOSIT_NOT_NEEDED", end: true };
  }
  // Task 100b: the deposit set in the payment settings, held under the state's cap (deposit-caps.ts)
  let deposit: { deposit_percent_bp: number; deposit_state: string | null } | null = null;
  if (amount === "deposit") {
    const { data, error } = await ctx.db.select("payment_settings", "deposit_percent_bp, deposit_state").maybeSingle();
    if (error) throw new DbError("read the deposit setting", error.code);
    deposit = (data as typeof deposit) ?? { deposit_percent_bp: DEFAULT_DEPOSIT_BP, deposit_state: null };
  }
  const cents =
    typeof amount === "object"
      ? "deal_percent_bp" in amount
        ? percentOf(deal?.value_cents ?? 0, amount.deal_percent_bp) // Task 35: a deposit, a percent of the deal's value
        : amount.cents
      : amount === "invoice_total"
        ? (invoice?.total_cents ?? 0)
        : deposit
          ? depositCents(deal?.value_cents ?? 0, deposit.deposit_percent_bp, deposit.deposit_state)
          : (deal?.value_cents ?? 0);
  if (cents <= 0) throw new ProviderError("NO_AMOUNT", 400, false, null);
  const provider = await payProvider(ctx, step);
  let contact: { email: string | null; name: string | null } = { email: null, name: null };
  if (ctx.run.contact_id !== null) {
    const { data, error } = await ctx.db.select("contacts", "first_name, last_name, email").eq("id", ctx.run.contact_id).maybeSingle();
    if (error) throw new DbError("read the contact", error.code);
    const row = data as { first_name: string | null; last_name: string | null; email: string | null } | null;
    contact = { email: row?.email?.trim() || null, name: [row?.first_name, row?.last_name].filter(Boolean).join(" ").trim() || null };
  }
  const link = await provider.createLink(payContext(ctx), { amountCents: cents, description, contact }, key);
  if (invoice && (invoice.provider_invoice_id === null || invoice.provider_invoice_id === link.providerInvoiceId)) {
    const { error } = await ctx.db.update("invoices", { provider: provider.key, provider_invoice_id: link.providerInvoiceId, hosted_url: link.url }).eq("id", invoice.id);
    if (error) throw new DbError("keep the payment link", error.code);
  } else {
    // EN160a: a retry finds the invoice its first try kept (by provider and the provider's id) before inserting, so it takes no number
    const { data: kept, error: keptError } = await ctx.db.select("invoices", "id").eq("provider", provider.key).eq("provider_invoice_id", link.providerInvoiceId).maybeSingle();
    if (keptError) throw new DbError("find the payment link", keptError.code);
    const { error } = kept ? { error: null } : await ctx.db.upsert(
      "invoices",
      {
        contact_id: ctx.run.contact_id,
        opportunity_id: invoice ? invoice.opportunity_id : (deal?.id ?? null),
        provider: provider.key,
        provider_invoice_id: link.providerInvoiceId,
        kind: "payment_link",
        status: "open",
        total_cents: cents,
        description,
        hosted_url: link.url,
        deposit: isDeposit, // Task 101: its payment asks for no review and ends no job
      },
      { onConflict: "client_id,provider,provider_invoice_id", ignoreDuplicates: true },
    );
    if (error) throw new DbError("keep the payment link", error.code);
  }
  return { status: "done", providerRef: link.providerInvoiceId, vars: { pay_link: link.url } };
};

// "Refund the payment": the newest counted payment of the run's invoice, refunded in full for what is left, through its own provider when
// that provider refunds (CAPABILITIES) and is the client's provider now. The provider's webhook then records the refund (payment_record).
// AIO-1 B9: its key is the payment row's and the amount's (paymentRefundKey), not the step's, so two runs refunding the same payment's
// remainder get one refund: Stripe answers the second with the first's result, Authorize.net's claim (provider_request_begin) says done.
export const paymentRefundKey = (clientId: number, paymentId: number, cents: number) => `payment-refund:${clientId}:${paymentId}:${cents}`;
const refundPayment: Executor = async (ctx, _node, _key, step) => {
  const invoice = await loadInvoice(ctx.db, ctx.run);
  if (!invoice) throw new ProviderError("NO_INVOICE", 400, false, null);
  const { data, error } = await ctx.db
    .select("payments", "id, provider, provider_payment_id, amount_cents, refunded_cents")
    .eq("invoice_id", invoice.id)
    .in("status", ["succeeded", "partially_refunded"])
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new DbError("read the payment", error.code);
  const payment = data as { id: number; provider: string; provider_payment_id: string; amount_cents: number; refunded_cents: number } | null;
  if (!payment) throw new ProviderError("NO_PAYMENT", 400, false, null);
  const provider = await payProvider(ctx, step);
  if (provider.key !== payment.provider || !provider.refund || !isPaymentProvider(provider.key) || !CAPABILITIES[provider.key].refunds)
    throw new ProviderError("REFUND_NOT_SUPPORTED", 400, false, null);
  const cents = payment.amount_cents - payment.refunded_cents;
  try {
    await provider.refund(payContext(ctx), payment.provider_payment_id, cents, paymentRefundKey(ctx.run.client_id, payment.id, cents));
  } catch (error) {
    throw refundFailure(error);
  }
  return { status: "done", providerRef: payment.provider_payment_id };
};
// AIO-1 fix round 1 (security L2): Stripe keeps a refused refund's answer for 24 hours under its key, so trying again says the same:
// REFUND_REFUSED tells the owner to check the payment and refund it by hand (Authorize.net's unknown outcome says so too). Busy and
// timed-out answers (408, 409, 423, 429) and Stripe's own failures keep their codes.
export const refundFailure = (error: unknown): unknown =>
  error instanceof ProviderError && /^STRIPE_HTTP_4\d\d$/.test(error.code) && ![408, 409, 423, 429].includes(error.status ?? 0)
    ? new ProviderError("REFUND_REFUSED", error.status, true, null)
    : error;

// ---------------------------------------------------------------- subscriptions (Task 37)

const RUNNING = ["trialing", "active", "past_due", "unpaid"];

// The run's subscription: the one its event names (vars.subscription_id), else its invoice's (a failed renewal kept here), else its
// contact's newest running one.
async function runSubscription(ctx: StepContext): Promise<SubscriptionRow | null> {
  const named = (ctx.run.vars as Record<string, unknown> | null)?.subscription_id;
  let id = typeof named === "string" && /^[1-9]\d{0,17}$/.test(named) ? Number(named) : null;
  if (id === null) id = (await loadInvoice(ctx.db, ctx.run))?.subscription_id ?? null;
  const query = ctx.db.select("subscriptions", SUBSCRIPTION_COLUMNS);
  const { data, error } = await (id !== null
    ? query.eq("id", id).maybeSingle()
    : ctx.run.contact_id === null
      ? { data: null, error: null }
      : query.eq("contact_id", ctx.run.contact_id).in("status", RUNNING).order("id", { ascending: false }).limit(1).maybeSingle());
  if (error) throw new DbError("read the subscription", error.code);
  return (data as SubscriptionRow | null) ?? null;
}

// "Cancel the subscription": the run's subscription, or (older_active) the contact's running subscriptions at the same provider that
// started there before it (an upgrade ends the old plan, add-ons too), each cancelled at its provider once (cancelAtProvider), keyed per
// subscription and renewal. The step names
// the provider's connection, so a refusal for access holds it (CONNECTION_INVALID).
const cancelSubscription: Executor = async (ctx, node, key, step) => {
  const { at_period_end: atPeriodEnd, which } = node.params as { at_period_end: boolean; which: "this" | "older_active" | "replaced" };
  const sub = await runSubscription(ctx);
  if (!sub) throw new ProviderError("NO_SUBSCRIPTION", 400, false, null);
  let targets = [sub];
  if (which === "older_active" || which === "replaced") {
    if (sub.contact_id === null) return { status: "done", code: "NO_OTHER_SUBSCRIPTION" };
    // fix round 1 (I-2): "older" is Stripe's own start, not the order the mirror saw them in
    if (!sub.provider_started_at) return { status: "done", code: "NO_OTHER_SUBSCRIPTION" };
    const { data, error } = await ctx.db
      .select("subscriptions", SUBSCRIPTION_COLUMNS)
      .eq("contact_id", sub.contact_id)
      .eq("provider", sub.provider)
      .neq("id", sub.id)
      .lt("provider_started_at", sub.provider_started_at)
      .in("status", RUNNING)
      .order("provider_started_at")
      .limit(20);
    if (error) throw new DbError("read the contact's subscriptions", error.code);
    targets = (data ?? []) as SubscriptionRow[];
    // Task 101 (fix round 1, I-2): only the plan this one replaces, else a person chooses (replacedPlan)
    if (which === "replaced") {
      const replaced = replacedPlan(sub, targets);
      targets = replaced ? [replaced] : [];
    }
  }
  step.connection = sub.provider;
  let changed = 0;
  for (const target of targets) if (await cancelAtProvider(payContext(ctx), target, atPeriodEnd, `${key}:${target.id}`, null)) changed++;
  const code = changed > 0 ? undefined : which !== "this" && targets.length === 0 ? "NO_OTHER_SUBSCRIPTION" : "ALREADY_CANCELLED";
  return { status: "done", providerRef: sub.provider_subscription_id, ...(code && { code }) };
};

// "Try the payment again", when the provider keeps the customer's card (step.ts sends the pay link otherwise): the run's subscription
// renewal read again at the provider (EN230), then charged under the step's key only when the provider has stopped retrying it. One paid
// since is done (ALREADY_PAID); one the provider will retry itself is done with nothing charged (PROVIDER_RETRYING: step.ts sends the
// hosted page in that case, so this is only a race between its read and this one).
const retryPayment: Executor = async (ctx, _node, key, step) => {
  const invoice = await loadInvoice(ctx.db, ctx.run);
  if (!invoice) throw new ProviderError("NO_INVOICE", 400, false, null);
  if (invoice.status === "paid") return { status: "done", code: "ALREADY_PAID" };
  // Task 101 (EN245 b): a card refused for good is never charged again (Visa and Mastercard forbid it; Stripe's hard declines)
  if (invoice.card_unusable_at) throw new ProviderError("CARD_UNUSABLE", 402, false, null);
  if (!["open", "partially_paid"].includes(invoice.status)) throw new ProviderError("NO_INVOICE", 400, false, null);
  const provider = isPaymentProvider(invoice.provider) ? paymentProvider(invoice.provider) : null;
  if (!provider?.retryCharge || !invoice.provider_invoice_id) throw new ProviderError("RETRY_NOT_SUPPORTED", 400, false, null);
  step.connection = provider.key;
  const state = provider.retryState ? await provider.retryState(payContext(ctx), invoice.provider_invoice_id) : "chargeable";
  if (state === "paid") return { status: "done", code: "ALREADY_PAID" };
  if (state === "provider_retrying") return { status: "done", code: "PROVIDER_RETRYING" };
  if (state === "closed") throw new ProviderError("INVOICE_CLOSED", 400, false, null);
  try {
    await provider.retryCharge(payContext(ctx), invoice.provider_invoice_id, key);
  } catch (error) {
    // Task 101: refused for good: the invoice says so at once (the provider's own failed-payment event says it again), so the workflow's
    // "Card can't be used" path and every later retry see it without waiting for that event
    if (error instanceof ProviderError && error.code === "CARD_UNUSABLE") {
      const { error: markError } = await ctx.db.update("invoices", { card_unusable_at: new Date(ctx.now).toISOString() }).eq("id", invoice.id).is("card_unusable_at", null);
      if (markError) throw new DbError("mark the card unusable", markError.code);
    }
    throw error;
  }
  return { status: "done", providerRef: invoice.provider_invoice_id };
};

/** EN230: where a renewal that charges a saved card stands at its provider now (null when it charges no saved card here). */
export async function renewalRetryState(ctx: StepContext, invoice: { provider: string; provider_invoice_id: string | null; subscription_id: number | null } | null) {
  if (!chargesSavedCard(invoice) || !invoice?.provider_invoice_id || !isPaymentProvider(invoice.provider)) return null;
  const provider = paymentProvider(invoice.provider);
  return provider?.retryState ? provider.retryState(payContext(ctx), invoice.provider_invoice_id) : "chargeable";
}

/** Whether "Try the payment again" charges the saved card (Task 37): a subscription renewal kept here, at a provider that retries off
 *  session. Anything else gets its pay link again. */
export function chargesSavedCard(invoice: { provider: string; subscription_id: number | null } | null): boolean {
  return !!invoice && invoice.subscription_id !== null && isPaymentProvider(invoice.provider) && CAPABILITIES[invoice.provider].offSessionRetry;
}

// ---------------------------------------------------------------- the agency's dunning (Task 25)

// "Get the failed invoice's pay link": the invoice agency.payment_failed named (the run's vars.stripe_invoice_id, from the event), re-read
// from Trifecta's Stripe account. Its hosted_invoice_url goes to vars.pay_link for {{invoice.pay_link}} (EN164). Only for the agency's
// own client for alerts, and only when the invoice's customer is a client whose billing contact is the run's contact
// (billing_contact_pays): any other client's workflow, or another contact, gets no Trifecta invoice. Nothing from client_billing goes
// into the run (carry 7).
const INVOICE_ID = /^in_[A-Za-z0-9]{1,250}$/;
const invoicePayLink: Executor = async (ctx) => {
  const invoiceId = (ctx.run.vars as Record<string, unknown> | null)?.stripe_invoice_id;
  if (typeof invoiceId !== "string" || !INVOICE_ID.test(invoiceId) || ctx.run.contact_id === null) throw new ProviderError("STRIPE_NO_INVOICE", 400, false, null);
  let invoice;
  try {
    invoice = await stripeClient().invoices.retrieve(invoiceId);
  } catch (error) {
    throw stripeFailure(error);
  }
  const customer = typeof invoice.customer === "string" ? invoice.customer : (invoice.customer?.id ?? "");
  const { data: pays, error } = await ctx.db.rpc("billing_contact_pays", { p_contact_id: ctx.run.contact_id, p_customer_id: customer });
  if (error) throw new DbError("check who pays the invoice", error.code);
  if (!pays) throw new ProviderError("STRIPE_AGENCY_ONLY", 400, false, null);
  if (!invoice.hosted_invoice_url) throw new ProviderError("STRIPE_NO_PAY_LINK", 400, false, null);
  return { status: "done", providerRef: invoiceId, vars: { pay_link: invoice.hosted_invoice_url } };
};

// ---------------------------------------------------------------- the registry

// One line per connector task.
export const EXECUTORS: Record<string, Executor> = {
  "webhook.send": sendWebhook, // Task 12
  internal_notice: internalNotice, // Task 21
  "calendar.create_event": createEvent, // Task 22
  "gbp.reply": gbpReply, // Task 31
  "digest.send": digestSend, // Task 23
  "signing.send": signingSend, // Task 85b
  "payment.create_link": createLink, // Task 24
  "payment.refund": refundPayment, // Task 24
  "stripe.invoice_pay_link": invoicePayLink, // Task 25
  "payment.cancel_subscription": cancelSubscription, // Task 37
  "payment.retry": retryPayment, // Task 37 (the charge; step.ts sends the pay link for the others)
};

// The email an outside step gives engine_begin, by action kind (a staff notice's, the daily summary's).
export const EXECUTOR_SENDS: Record<string, (ctx: StepContext, node: ActionNode) => Promise<Prepared>> = {
  internal_notice: noticeEmail,
  "digest.send": digestEmail,
};

export const executorFor = (kind: string): Executor | undefined => (Object.hasOwn(EXECUTORS, kind) ? EXECUTORS[kind] : undefined);
