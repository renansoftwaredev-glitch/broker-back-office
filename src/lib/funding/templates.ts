// What a funding or credit-repair client reads: the message templates and every fixed string of the /d/ document link page. Each one
// passes claimProblems (templates.test.ts) and names only the business. Kept free of server-only imports: it takes the Supabase type only
// from common.ts, and `fail` from the import-free result.ts.
import type { Supabase } from "@/lib/actions/common";
import { fail } from "@/lib/actions/result";
import { type ClaimContext, claimProblems } from "./claims";

// What a message is about. The engine's send gate lets a status-only client's texts through only for the first four (spec §11 rule 14).
// Task F2-A0 (funding spec §5.2 h, G5): offer, the two "other funding" emails, which go by email only, as marketing (client_messages'
// content_class check matches this list).
export type ContentClass = "status" | "document" | "stip" | "appointment" | "offer";
export type TemplateKey =
  | "documents_missing" | "stip_requested" | "offer_ready" | "application_ready" | "status_update" | "appointment_reminder"
  | "fee_agreement_ready" | "owner_sign_ready" | "renewal_ready" | "growth_steps" | "lenders_consent_ready" | SystemTemplate;
// Task F1-2a (funding spec §15.5, I16): the two system emails, a named exception to FN003. The applicant asked for them a moment ago, they
// carry the link and nothing of the file, and only their service-role definers queue them (funding_intake_submit, link_new_link_request),
// to the email on file; the send adds their token (src/lib/connectors/client-messages.ts). No member queues one.
// Broker P1 Task 5: application_from_partner, the owner's link when an agent sends their file (partner_file_submit queues it).
export const SYSTEM_TEMPLATES = ["application_continue", "link_new", "application_from_partner"] as const;
export type SystemTemplate = (typeof SYSTEM_TEMPLATES)[number];
export const isSystemTemplate = (key: string): key is SystemTemplate => (SYSTEM_TEMPLATES as readonly string[]).includes(key);

// Task F1-2b (funding spec §15.2, FN003): a template whose body holds {link} goes only after a person approves it in the Send dialog
// (client_message_approve, which queues it with the deal's link), or is one of the two system templates; client_messages' {link} check
// lists the same templates. {missing}, {total} and {stip} are filled at send from the link's items now (I15), never stored.
export const NEEDS_APPROVAL = "This message needs a person's approval before it goes."; // FN003 (CODE_MESSAGES)

// Placeholders: {business}, {first_name}, {link}, {missing}, {total}, {stip}, {count}, {when}, {steps}. Callers fill an appointment's
// {when} with formatDateTime(starts_at, clients.timezone) from src/lib/format.ts; the growth steps' {steps} and {when} are filled at approval. Every placeholder sits next to non-letters, so no value can
// join a template word into a new one, and checking the raw template (tokens and all) is enough.
// Fix round 1 (EN704, concern 4): `many` is a template's words for one message that names more than one item; renderTemplate uses them when
// the send fills {count} with 2 or more.
type Words = { subject: string; body: string };
export const CLIENT_TEMPLATES: Readonly<Record<TemplateKey, Readonly<{ content_class: ContentClass } & Words & { many?: Words }>>> = {
  documents_missing: {
    content_class: "document",
    subject: "Documents still missing: {missing} of {total}",
    body: "Hi {first_name}, {business} still needs {missing} of {total} documents for your file.\n\nYou can upload them here: {link}",
  },
  stip_requested: {
    content_class: "stip",
    subject: "{business} needs one more item: {stip}",
    body: "Hi {first_name}, {business} needs one more item for your file: {stip}\n\nYou can upload it here: {link}",
    many: {
      subject: "{business} needs {count} more items: {stip}",
      body: "Hi {first_name}, {business} needs {count} more items for your file: {stip}\n\nYou can upload them here: {link}",
    },
  },
  offer_ready: {
    content_class: "status",
    subject: "Your offer is ready to review",
    body: "Hi {first_name}, {business} has an offer for you to review.\n\nYou can see it here: {link}",
  },
  application_ready: {
    content_class: "document",
    subject: "Your application with {business} is ready to sign",
    body: "Hi {first_name}, your application with {business} is ready to sign. You can review and sign it here: {link}",
  },
  status_update: {
    content_class: "status",
    subject: "An update on your file",
    body: "Hi {first_name}, {business} has an update on your file. Reply to this message or call us to go over it.",
  },
  appointment_reminder: {
    content_class: "appointment",
    subject: "Your appointment with {business}",
    body: "Hi {first_name}, this is a reminder of your appointment with {business} on {when}. Reply to this message if you need a different time.",
  },
  application_continue: {
    content_class: "document",
    subject: "Continue your application with {business}",
    body: "Hi {first_name}, here is your link to continue your application with {business}: {link}\n\nIf you did not ask for this, ignore this email.",
  },
  link_new: {
    content_class: "document",
    subject: "Your new link from {business}",
    body: "Hi {first_name}, here is a new link to your file with {business}: {link}",
  },
  application_from_partner: {
    content_class: "document",
    subject: "Finish your funding application with {business}",
    body: "Hi {first_name}, your funding request with {business} is started. Finish the application, sign it, and add any missing documents here: {link}",
  },
  // Task F2-A0 (funding spec §5.2 h): the fee agreement (§5.4), an owner's signature (§6.5; the owner is the message's contact), a renewal
  // (§10.4) and the growth steps (§11.4). The last two are class offer: a won or lost business funding deal, email marketing consent.
  fee_agreement_ready: {
    content_class: "document",
    subject: "Please sign our fee agreement",
    body: "Hi {first_name}, please read and sign {business}'s fee agreement for your funding file here: {link}",
  },
  owner_sign_ready: {
    content_class: "document",
    subject: "Please add your details and sign",
    body: "Hi {first_name}, you are listed as an owner on a business funding application with {business}. Please add your details and sign here: {link}",
  },
  // Task F2-H (Must fix 2): the lenders' application consent, one request naming each lender (the link page names them)
  lenders_consent_ready: {
    content_class: "document",
    subject: "Please allow us to send your application",
    body: "Hi {first_name}, {business} would like to send your application to the lenders named at this link. Please read who they are and agree here: {link}",
  },
  renewal_ready: {
    content_class: "offer",
    subject: "Checking in about your business funding",
    body: "Hi {first_name}, your business has paid down a good part of its current funding. Many lenders look at new funding at this stage. If you would like {business} to check what is open to you, reply to this email or call us. This is not an offer or an approval.",
  },
  growth_steps: {
    content_class: "offer",
    subject: "What lenders look for next",
    body: "Hi {first_name}, here is what the lenders we work with look for, and where your business stands today:\n{steps}\nIf you want, we can check again on {when}. Lenders decide on their own; this is not a promise of approval.",
  },
};

// Fills every {name} in one pass, so a value that itself holds "{link}" stays plain text. An absent or empty value throws: a client
// never receives a raw "{link}".
const fill = (text: string, values: Record<string, string>): string =>
  text.replace(/\{([a-z_]+)\}/g, (_, name: string) => {
    const value = values[name];
    if (!value) throw new Error(`missing placeholder ${name}`);
    return value;
  });

// Fix round 1 (EN652, review I1): whether a typed {when} is a time exactly as formatDateTime writes it ("Nov 9, 2026, 9:00 AM CST", with
// an ordinary, no-break or narrow no-break space before AM or PM, as ICU versions differ). The send texts an appointment reminder only
// then (src/lib/connectors/client-messages.ts): {when} is typed into the queued row, so any other words (an offer, an amount, a link)
// go by email.
// ponytail: the zone names are the US and Canada abbreviations en-US writes, UTC, GMT and GMT offsets other than +0. Every US zone passes;
// a zone written another way (another ICU, or the few written "GMT+0", as Europe/Lisbon in winter) sends its reminder by email.
const WHEN =
  /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (?:[1-9]|[12]\d|3[01]), \d{4}, (?:[1-9]|1[0-2]):[0-5]\d[ \u00a0\u202f](?:AM|PM) (?:A[DS]T|AK[DS]T|C[DS]T|E[DS]T|HA[DS]T|HST|M[DS]T|P[DS]T|UTC|GMT(?:[+-](?:[1-9]|1[0-4])(?::[0-5]\d)?)?)$/;
export const isFormattedWhen = (value: string): boolean => WHEN.test(value);

// Fix round 2 (EN655, re-review R-I1): whether a contact's first name is a plain name a text may carry: letters and combining marks only, at
// most 3 words joined by single spaces, hyphens or apostrophes ("María José", "O'Neil", "Jean-Luc"), no digits, at most 30 characters.
// The first name is a record any member types, so anything else (an offer, an amount, a link) sends the message by email
// (src/lib/connectors/client-messages.ts). No claims check here: a contact named Claude still gets the text.
const PLAIN_NAME = /^[\p{L}\p{M}]+(?:[ '’-][\p{L}\p{M}]+){0,2}$/u;
export const isPlainName = (value: string): boolean => value.length <= 30 && PLAIN_NAME.test(value);

export const renderTemplate = (key: TemplateKey, values: Record<string, string>): { subject: string; body: string } => {
  const t = CLIENT_TEMPLATES[key];
  const words = t.many && Number(values.count) > 1 ? t.many : t;
  return { subject: fill(words.subject, values), body: fill(words.body, values) };
};

// The values staff type for one message: a stip's title, which the send fills from the link's request (I15) and checks again, and the
// growth steps filled at approval (F2-A0, spec §11.2). The others come from records (business, first_name, when) or the system (link,
// missing, total) and are never checked: a business or a person may well be called "Claude".
const STAFF_TYPED = ["stip", "steps"] as const;

// The claims check split by source: the raw template subject and body, and the staff-typed values. Never run claimProblems on
// rendered output, which would read a record's name as copy.
export const messageProblems = (key: TemplateKey, values: Record<string, string>, ctx?: ClaimContext): string[] => {
  const { subject, body, many } = CLIENT_TEMPLATES[key];
  const texts = [subject, body, ...(many ? [many.subject, many.body] : []), ...STAFF_TYPED.flatMap((name) => values[name] ?? [])];
  return [...new Set(texts.flatMap((text) => claimProblems(text, ctx)))];
};

// The /d/ page's strings live in link-copy.ts, which imports nothing that holds the claims check's word lists, so the page's own script
// does not carry them; they are re-exported here for the server code and the claims test.
export { LINK_COPY } from "./link-copy";

// The seam (spec §2). A message with no contact is a dated task, and a person sends it from their own email or phone. Every other message is
// queued for the automation engine (engine Task 72: client_message_queue, without any link), which sends it within the texting rules and
// makes this same task when it cannot. Task F1-2b (§15.2, §15.3, FN003): a template that needs the document link is refused here, never a
// one-time-link task: it goes through the Send dialog's approval (client_message_approve). Only the subject is filled, so the task title
// never carries a link. A claims problem in the staff-typed values comes back as the action's failure, before anything is written.
export async function queueClientMessage(
  supabase: Supabase,
  input: {
    client_id: number;
    contact_id: number | null;
    opportunity_id: number | null;
    template: TemplateKey;
    values: Record<string, string>;
    due_at: string;
    assignee_user_id: string;
  },
): Promise<void> {
  if (isSystemTemplate(input.template)) throw fail("The system sends this message itself."); // F1-2a (I16): their definers queue them
  // F2-A0 (funding spec G5): an offer email goes only from the Send dialog's approval too (client_messages_offer_check says the same)
  if (CLIENT_TEMPLATES[input.template].body.includes("{link}") || CLIENT_TEMPLATES[input.template].content_class === "offer") throw fail(NEEDS_APPROVAL);
  const problem = messageProblems(input.template, input.values)[0];
  if (problem) throw fail(problem);
  const template = CLIENT_TEMPLATES[input.template];
  const subject = fill(template.subject, input.values);
  // an offer is never texted (FR80, engine Task 72 review m3): it stays the staff task even if its template stops needing the link
  if (input.contact_id !== null && input.template !== "offer_ready") {
    const values = Object.fromEntries(Object.entries(input.values).filter(([name]) => name !== "link"));
    const { error } = await supabase.rpc("client_message_queue", {
      p_client_id: input.client_id,
      p_contact_id: input.contact_id,
      p_opportunity_id: input.opportunity_id as number, // the generated types call every argument required; the deal may be none
      p_template: input.template,
      p_content_class: template.content_class,
      p_values: values,
      p_fallback_title: `Send the client: ${subject}`.slice(0, 200), // the column's limit
      p_due_at: input.due_at,
      p_assignee: input.assignee_user_id,
    });
    // the one unique rule on queued messages: one status update waits per deal (review m5)
    if (error?.code === "23505") throw fail("A status update is already waiting to go.");
    if (error) {
      console.error("could not queue the client message", { code: error.code }); // SEC-1 fix round 1 (M1): the code only
      throw fail("Could not queue the message. Please try again.");
    }
    return;
  }
  const { error } = await supabase.from("tasks").insert({
    client_id: input.client_id,
    contact_id: input.contact_id,
    opportunity_id: input.opportunity_id,
    title: `Send the client: ${subject}`,
    due_at: input.due_at,
    assignee_user_id: input.assignee_user_id,
  });
  if (error) {
    // The code only, as dbFailure logs it (that helper is server-only, see the top of this file; SEC-1 fix round 1, M1).
    console.error("could not add the reminder task", { code: error.code });
    throw fail("Could not add the reminder task. Please try again.");
  }
}
