"use server";

// "Send a status update" on a funding deal (engine Task 72, EN11): F's status_update template ("An update on your file") to the deal's
// contact, due now. queueClientMessage queues it for the engine, which texts it through the client's provider (GoHighLevel or Twilio, Ruling
// EN962) within the texting rules or emails it
// at its next tick (within the minute); when neither can go, the assigned member (the sender) gets F's task "Send the client: An update on
// your file". The deal's timeline shows the message once sent. Any member who reaches the client may send it.
import { z } from "zod";
import { contentCheck } from "@/lib/automation/content";
import type { Json } from "@/lib/database.types";
import { requireFundingClient } from "@/lib/data/lenders";
import { dayWords } from "@/lib/format";
import { isItemKey } from "@/lib/funding/items";
import { CLIENT_TEMPLATES, messageProblems, queueClientMessage } from "@/lib/funding/templates";
import { attempt, begin, dbFailure, fail, isDay, recordId, requiredText } from "./common";
import type { ActionResult } from "./result";

const schema = z.object({ opportunity_id: recordId("Choose a deal") });

export async function sendStatusUpdate(input: { opportunity_id: number }): Promise<ActionResult<{ queued: boolean }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(schema, input);
    const { data: deal, error } = await supabase.from("opportunities").select("client_id, contact_id").eq("id", data.opportunity_id).maybeSingle();
    if (error) throw dbFailure(error, "read the deal");
    if (!deal) throw fail("Deal not found.");
    await requireFundingClient(supabase, deal.client_id, "Status updates are for deals of clients on the funding pack.");
    if (deal.contact_id === null) throw fail("Add a contact to this deal to send a status update.");
    await queueClientMessage(supabase, {
      client_id: deal.client_id,
      contact_id: deal.contact_id,
      opportunity_id: data.opportunity_id,
      template: "status_update",
      values: {},
      due_at: new Date().toISOString(),
      assignee_user_id: userId,
    });
    return { ok: true, data: { queued: true } };
  });
}

// ---------------------------------------------------------------- Task F1-2b: the Send dialog (funding spec §15.2, §15.4, I15, I16)

// The messages a person approves in the Send dialog. Never the two system emails (I16): only their service-role definers queue them.
// Task F2-A0 fix round 1 (EN882, I1): and the four F-2 messages (funding spec §5.2 h), so their screens only call this.
const APPROVED_TEMPLATES = ["documents_missing", "stip_requested", "offer_ready", "application_ready", "status_update",
  "fee_agreement_ready", "owner_sign_ready", "renewal_ready", "growth_steps", "lenders_consent_ready"] as const;
type Approved = (typeof APPROVED_TEMPLATES)[number];

// Task F2-G (C568): the send's own checks on the typed growth steps, said before anything is queued; at send a refused one became the
// staff task in silence. The claims check (messageProblems, as the send runs it), then the content gate of a marketing email (contentCheck
// on the steps: the template's own words pass it).
const CONTENT_WORDS = {
  REG_Z_TERM: "Take out the payment terms, such as an amount a month or a number of payments: an email about other funding cannot carry them.",
  REVENUE_PROMISE: "Take out the promise of results: an email about other funding cannot carry it.",
  CARD_NUMBER: "Take out the card or Social Security number: no email may carry one.",
} as const;
function stepsProblem(steps: string): string | null {
  const claim = messageProblems("growth_steps", { steps })[0];
  if (claim) return claim;
  const checked = contentCheck(steps, { channel: "email", purpose: "marketing", firstSms: false, businessName: "" });
  return checked.ok ? null : CONTENT_WORDS[checked.code];
}

// The values a template takes, typed by a person or a screen and checked here (the database checks the owner again); every other template
// takes none. growth_steps: the steps as the card words them, and the recheck day, which the email says in words ("Mar 1, 2027").
const TEMPLATE_VALUES: Partial<Record<Approved, z.ZodType>> = {
  owner_sign_ready: z.strictObject({ contact_id: recordId("Choose the owner") }),
  growth_steps: z.strictObject({
    steps: requiredText("Add the steps", 800)
      // F2-G: the stored values hold at most 2,000 bytes as JSON text (client_messages_values check), so the steps at most 1,500 as stored:
      // measured as JSON (fix round 1, EN887 M6: the quotes, and each line break as two characters)
      .refine((steps) => new TextEncoder().encode(JSON.stringify(steps)).length <= 1500, "These steps are too long for one email. Shorten them or take one out.")
      .superRefine((steps, ctx) => {
        const problem = stepsProblem(steps);
        if (problem) ctx.addIssue({ code: "custom", message: problem });
      }),
    when: z.string({ error: "Use a date" }).refine(isDay, "Use a date").transform(dayWords),
  }),
};
const NO_VALUES = z.strictObject({}, { error: "This message takes no values" });

// client_message_approve's refusals in plain words, said as they are; any other 22023 gets general words.
const APPROVE_REFUSALS = [
  "Publish the offer first.",
  "This deal has no open link for its contact. Make one first.",
  "Reminders go only with documents, a lender's item or the application.",
  "This deal's link has no application to sign.",
  "Add a contact to this deal first.",
  "Messages to clients are for deals of clients on the funding pack.",
  "Choose the items this message asks for.",
  // fix round 1 (EN704, I2): the send would skip either at once (DEAL_CLOSED, RECEIVED); FN010 (no open link asks for the items) is CODE_MESSAGES'
  "This deal is closed: nothing more goes to the client.",
  "We already have everything this message asks for.", // F1-2g fix round 1 (M3): the client, or staff through the vault
  // F2-A0 (spec §5.2 h, G5)
  "This message is for business funding deals only.",
  "This email goes only on a won or lost deal.",
  "Only owners with 20% or more are asked.",
];
// F2-A0: the refusals that name the contact, said as they are when they read exactly so (one line, a name of at most 200 characters)
const NAMED_REFUSALS = [/^[^\n]{1,200} has not agreed to emails about other funding\. Call instead\.$/];
// FN010's own words for the linked F-2 messages: the Ask button made their link, so pressing it again is the way out (F2-H: the lenders' consent)
const LINK_REFUSAL = /^No open link of this deal asks (?:for the fee agreement|[^\n]{1,200} to (?:sign the application|allow the lenders))\. Press Ask [^\n]{1,200} again\.$/;
const OWN_LINK_REFUSAL = new Set<Approved>(["fee_agreement_ready", "owner_sign_ready", "lenders_consent_ready"]);

const approveSchema = z
  .object({
    opportunity_id: recordId("Choose a deal"),
    template: z.enum(APPROVED_TEMPLATES, { error: "Choose a message to send" }),
    item_keys: z.array(z.string(), { error: "Choose items from the list" }).max(20, "Choose at most 20 items").refine((keys) => keys.every(isItemKey), "Choose items from the list"),
    reminders: z.boolean(),
    values: z.unknown().optional(),
  })
  .transform((input, ctx) => {
    const parsed = (TEMPLATE_VALUES[input.template] ?? NO_VALUES).safeParse(input.values ?? {});
    if (parsed.success) return { ...input, values: parsed.data as Record<string, unknown> };
    for (const issue of parsed.error.issues) ctx.issues.push({ code: "custom", message: issue.message, input: input.values, path: ["values", ...issue.path] });
    return z.NEVER;
  });

// "Send" in the Send dialog: the member's approval of one message to the deal's client (the email they read), and with reminders the same
// message again on day 1, 3 and 7 until each item is received (D22). The database checks who may approve and what (§15.4), and queues them;
// the engine sends each, filling the counts and the stip from the link's items at send (I15). Values are typed only for the F-2 messages
// that take them (TEMPLATE_VALUES: the owner of owner_sign_ready, the growth steps and their day).
export async function approveClientMessage(input: {
  opportunity_id: number;
  template: Approved;
  item_keys: string[];
  reminders: boolean;
  values?: { contact_id?: number; steps?: string; when?: string };
}): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(approveSchema, input);
    const { data: id, error } = await supabase.rpc("client_message_approve", {
      p_opportunity_id: data.opportunity_id,
      p_template: data.template,
      p_values: data.values as Json,
      p_item_keys: data.item_keys,
      p_reminders: data.reminders,
    });
    if (error?.code === "22023") {
      const plain = APPROVE_REFUSALS.includes(error.message) || NAMED_REFUSALS.some((words) => words.test(error.message));
      throw fail(plain ? error.message : "This message could not be approved. Reload the page and try again.");
    }
    if (error?.code === "FN010" && OWN_LINK_REFUSAL.has(data.template) && LINK_REFUSAL.test(error.message)) throw fail(error.message);
    // one status update waits per deal (review m5), and one offer email of each kind (F2-A0 fix round 1, M6)
    if (error?.code === "23505") throw fail(CLIENT_TEMPLATES[data.template].content_class === "offer" ? "This email is already waiting to be sent." : "A status update is already waiting to go.");
    if (error) throw dbFailure(error, "approve the message");
    return { ok: true, data: { id } };
  });
}

// "Cancel reminders": the approval's messages that still wait. Members who reach the client; a system email is never cancelled here.
export async function cancelClientMessages(input: { id: number }): Promise<ActionResult<{ cancelled: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ id: recordId() }), input);
    const { data: cancelled, error } = await supabase.rpc("client_message_cancel", { p_id: data.id });
    if (error?.code === "22023") throw fail("Only a message a person approved is cancelled here.");
    if (error) throw dbFailure(error, "cancel the reminders");
    if (cancelled === 0) throw fail("Nothing is waiting to go: these messages were already sent or cancelled.");
    return { ok: true, data: { cancelled } };
  });
}
