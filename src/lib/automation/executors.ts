// The outside steps that send no customer message (webhooks, payments, calendar events, staff notices): one executor per action kind,
// called between engine_begin and engine_finish (step.ts), which handle the lost-outcome table and the failure classes. Messages go
// through step.ts's own send path (the gate, the copy checks and the recipient the gate checked).
import "server-only";
import { appUrl } from "@/lib/app-url";
import { emailSenderFor } from "@/lib/connectors/email";
import { googleCalendar } from "@/lib/connectors/google/calendar";
import { sendWebhook } from "@/lib/connectors/webhooks/send";
import type { Json } from "@/lib/database.types";
import { stripSensitive } from "@/lib/funding/sensitive";
import { appointmentOpen, loadAppointment } from "./conditions";
import type { WorkflowNode } from "./definition";
import { DbError, ProviderError } from "./errors";
import { connectionProviders } from "./needs";
import type { StepContext } from "./step";

export type ActionNode = Extract<WorkflowNode, { type: "action" }>;

// What engine_begin was given and answered for the step: `send`, the email it recorded (a staff notice's, or null), and `to`, the
// addresses it checked. `connection`: the connection that email goes through (a failure marks it). The executor sets `sent` the moment
// something has left: an at-most-once step is never repeated after that (carry 2), so any failure that follows is "unknown".
export type ExecutorStep = { send: Json | null; to: Json | null; sent: boolean; connection?: string };

// `code`: a done step's note for the run log (a code with words in REASON_TEXT), such as ALREADY_IN_CALENDAR.
// `node.params` are the action's parsed params. `key` is the step key, `${run.id}:${node.id}:${run.visit_no}`: the same on every attempt of
// one step, so a resend carries the same id (same_id_resend) or idempotency key (idempotent_key). Throws ProviderError on failure.
export type Executor = (
  ctx: StepContext,
  node: ActionNode,
  key: string,
  step: ExecutorStep,
) => Promise<{ status: "done"; providerRef?: string; vars?: Record<string, string>; code?: string }>;

// ---------------------------------------------------------------- "Notify the team" (Task 21)

type NoticeTo = "owners_and_admins" | { user_id: string };
const noticeTo = (node: ActionNode) => (node.params as { to: NoticeTo }).to;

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
// only, at the addresses engine_begin reads): to the agency's owners and admins, or to one member, through the client's own email
// sender. No sender: no email, the task alone. `code`: the step fails before anything begins.
export type Prepared = { send: null } | { send: Json; provider: string; connection: string } | { code: string };
async function noticeEmail(ctx: StepContext, node: ActionNode): Promise<Prepared> {
  if (!(ctx.providers.email ?? emailSenderFor(ctx.db, ctx.client.settings))) return { send: null };
  const to = noticeTo(node);
  let users: string[];
  if (to === "owners_and_admins") {
    const { data, error } = await ctx.db.rpc("engine_owners_and_admins", {});
    if (error) throw new DbError("read the owners and admins", error.code);
    users = (data as string[] | null) ?? [];
  } else users = [to.user_id];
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
      body: `The workflow "${name}" for ${ctx.client.name} asks the team to follow up. A task was added for it.\n\nOpen it: ${link}\n`,
    },
  };
}

// The task first (made once per step key, assigned to the one member it names), then one email per address engine_begin checked. A
// failure before the first email left retries; after it, the step is unknown and nothing is sent again (carry 2).
const internalNotice: Executor = async (ctx, node, key, step) => {
  const to = noticeTo(node);
  const title = stripSensitive(`Follow up: the workflow "${await workflowName(ctx)}" asked the team`).text;
  const { error } = await ctx.db.upsert(
    "tasks",
    {
      contact_id: ctx.run.contact_id,
      opportunity_id: ctx.run.subject_type === "opportunity" ? ctx.run.subject_id : null,
      title,
      due_at: new Date(ctx.now).toISOString(),
      assignee_user_id: to === "owners_and_admins" ? null : to.user_id,
      engine_key: `notice:${key}`,
    },
    { onConflict: "client_id,engine_key", ignoreDuplicates: true },
  );
  if (error) throw new DbError("make the notice's task", error.code);
  const email = step.send as { subject?: unknown; body?: unknown } | null;
  const sender = ctx.providers.email ?? emailSenderFor(ctx.db, ctx.client.settings);
  const addresses = Array.isArray(step.to) ? step.to.filter((address): address is string => typeof address === "string") : [];
  if (!email || !sender) return { status: "done" };
  let first: string | undefined;
  for (const address of addresses) {
    const { providerId } = await sender.send({ clientId: ctx.run.client_id, to: address, subject: String(email.subject ?? ""), body: String(email.body ?? "") });
    first ??= providerId;
    step.sent = true;
  }
  return { status: "done", ...(first && { providerRef: first }) };
};

// ---------------------------------------------------------------- "Create a calendar event" (Task 22)

// The run's appointment as an event in the client's calendar (Google Calendar: the one built), its contact as the guest with no invite
// email (EN106). At most once: the event's id is made from the ids (EN105), so a person's retry after an unknown outcome finds the event
// instead of adding a second. A failure names the Google connection, so a reconnect wakes a step held for it. Review I2: an appointment
// that came from Google Calendar (re-review N3: that source only; a booking tool's still gets its event) is in that calendar already, so
// the step is done with nothing added and the run log says so; a cancelled or finished one gets no event (APPOINTMENT_CLOSED, permanent).
const createEvent: Executor = async (ctx, _node, _key, step) => {
  step.connection = "google";
  const appointment = await loadAppointment(ctx.db, ctx.run, ctx.now);
  if (!appointment) throw new ProviderError("NO_APPOINTMENT", 400, false, null);
  if (!appointmentOpen(appointment)) throw new ProviderError("APPOINTMENT_CLOSED", 400, false, null);
  if (appointment.source === "google") return { status: "done", code: "ALREADY_IN_CALENDAR", ...(appointment.external_id && { providerRef: appointment.external_id }) };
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

// ---------------------------------------------------------------- the registry

// One line per connector task.
export const EXECUTORS: Record<string, Executor> = {
  "webhook.send": sendWebhook, // Task 12
  internal_notice: internalNotice, // Task 21
  "calendar.create_event": createEvent, // Task 22
};

// The email an outside step gives engine_begin, by action kind (a staff notice's).
export const EXECUTOR_SENDS: Record<string, (ctx: StepContext, node: ActionNode) => Promise<Prepared>> = {
  internal_notice: noticeEmail,
};

export const executorFor = (kind: string): Executor | undefined => (Object.hasOwn(EXECUTORS, kind) ? EXECUTORS[kind] : undefined);
