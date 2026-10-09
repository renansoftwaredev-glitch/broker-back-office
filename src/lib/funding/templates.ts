// What a funding or credit-repair client reads: the message templates and every fixed string of the /d/ document link page. Each one
// passes claimProblems (templates.test.ts) and names only the business. Kept free of server-only imports: the link page's client
// component imports LINK_COPY, so this file takes the Supabase type only from common.ts, and `fail` from the import-free result.ts.
import type { Supabase } from "@/lib/actions/common";
import { fail } from "@/lib/actions/result";
import { type ClaimContext, claimProblems } from "./claims";
import { LINK_MAX_FILE_BYTES, LINK_MAX_FILES } from "./thresholds";

// What a message is about. The engine's send gate lets a status-only client's texts through only for these four (spec §11 rule 14).
export type ContentClass = "status" | "document" | "stip" | "appointment";
export type TemplateKey = "documents_missing" | "stip_requested" | "offer_ready" | "status_update" | "appointment_reminder";

// Placeholders: {business}, {first_name}, {link}, {missing}, {total}, {stip}, {when}. Callers fill {when} with
// formatDateTime(starts_at, clients.timezone) from src/lib/format.ts. Every placeholder sits next to non-letters, so no value can
// join a template word into a new one, and checking the raw template (tokens and all) is enough.
export const CLIENT_TEMPLATES: Readonly<Record<TemplateKey, Readonly<{ content_class: ContentClass; subject: string; body: string }>>> = {
  documents_missing: {
    content_class: "document",
    subject: "Documents still missing: {missing} of {total}",
    body: "Hi {first_name}, {business} still needs {missing} of {total} documents for your file.\n\nYou can upload them here: {link}",
  },
  stip_requested: {
    content_class: "stip",
    subject: "{business} needs one more item: {stip}",
    body: "Hi {first_name}, {business} needs one more item for your file: {stip}\n\nYou can upload it here: {link}",
  },
  offer_ready: {
    content_class: "status",
    subject: "Your offer is ready to review",
    body: "Hi {first_name}, {business} has an offer for you to review.\n\nYou can see it here: {link}",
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
};

// Fills every {name} in one pass, so a value that itself holds "{link}" stays plain text. An absent or empty value throws: a client
// never receives a raw "{link}".
const fill = (text: string, values: Record<string, string>): string =>
  text.replace(/\{([a-z_]+)\}/g, (_, name: string) => {
    const value = values[name];
    if (!value) throw new Error(`missing placeholder ${name}`);
    return value;
  });

export const renderTemplate = (key: TemplateKey, values: Record<string, string>): { subject: string; body: string } => ({
  subject: fill(CLIENT_TEMPLATES[key].subject, values),
  body: fill(CLIENT_TEMPLATES[key].body, values),
});

// The values staff type for one message. The others come from records (business, first_name, when) or the system (link, missing,
// total) and are never checked: a business or a person may well be called "Claude".
const STAFF_TYPED = ["stip"] as const;

// The claims check split by source: the raw template subject and body, and the staff-typed values. Never run claimProblems on
// rendered output, which would read a record's name as copy.
export const messageProblems = (key: TemplateKey, values: Record<string, string>, ctx?: ClaimContext): string[] => {
  const { subject, body } = CLIENT_TEMPLATES[key];
  const texts = [subject, body, ...STAFF_TYPED.flatMap((name) => values[name] ?? [])];
  return [...new Set(texts.flatMap((text) => claimProblems(text, ctx)))];
};

const MB = LINK_MAX_FILE_BYTES / (1024 * 1024);

// Every fixed string the /d/ page shows; it shows no other (FC32). Any failure, including a Storage or network error, shows one of these,
// never the error's own text. The h1 is `heading`, a space, then the business name.
export const LINK_COPY = {
  heading: "Documents for",
  needed: "What we need",
  authorizations: "Your authorizations",
  offers: "Your offers",
  statusNeeded: "Needed",
  statusReceived: "Received",
  statusAccepted: "Accepted",
  replace: "Please replace this file:",
  uploadLabel: "Choose a file",
  uploadHelp: `PDF, JPG, PNG or HEIC, up to ${MB} MB each. A file you upload is not shown here again.`,
  uploadButton: "Upload",
  uploading: "Uploading…",
  uploadType: "This file type is not accepted. Choose a PDF, JPG, PNG or HEIC file.",
  uploadSize: `This file is larger than ${MB} MB. Choose a smaller file.`,
  uploadLimit: `This link has reached its limit of ${LINK_MAX_FILES} files. Please contact us for a new link.`,
  uploadFailed: "The upload did not finish. Please try again.",
  network: "The page could not reach us. Check your connection and try again.",
  authorizationLead: "Read each box. Tick it only if you agree.",
  applicationLead: "Check these figures before you agree:",
  notConditional: "Agreeing is not a condition of purchase.",
  offerDisclosureLead: "Read this offer's disclosure before its figures:",
  chooseOffer: "I choose this offer",
  declineOffer: "Not for me",
  lenderAcceptance: "Acceptance itself happens with the lender",
  unavailable: "This link has expired or was turned off. Ask the person who sent it for a new one.",
  // Task 12: the page's metadata (its link preview), its 404 and error pages, and the upload and authorization steps
  title: "Documents",
  description: "Your document checklist.",
  notActive: "Link not active",
  loadFailed: "This page could not be loaded. Try again in a minute.",
  tryAgain: "Try again",
  uploadHelpLetter: "A letter may also be a plain text file.",
  uploadTypeLetter: "This file type is not accepted. Choose a PDF, JPG, PNG or HEIC file, or a plain text letter.",
  uploadMissing: "Choose a file first.",
  uploadEmpty: "This file is empty. Choose another file.",
  uploaded: "We received your file.",
  agree: "I agree",
  confirm: "Confirm",
  tickFirst: "Tick the box if you agree.",
  agreed: "You agreed to this.",
  agreeFailed: "Your answer was not saved. Please try again.",
  cannotAgree: "This box cannot be completed on this page. Ask the person who sent you this link.",
  // what an authorization covers, in words, before the tick (FR27)
  scopeDataClasses: "Documents and information shared",
  scopeLenderClasses: "Kinds of lender",
  scopePull: "Credit check",
  pullSoft: "Soft pull",
  pullHard: "Hard pull",
  scopeProduct: "Product",
  scopeIssuer: "Issuer",
  scopeReports: "Credit reports shared",
  yes: "Yes",
  no: "No",
  figureMonthlyRevenue: "Monthly revenue you stated",
  figureAnnualIncome: "Annual income you stated",
  figureMonthlyDebt: "Monthly debt payments you stated",
} as const;

// The seam (spec §2): until the automation engine ships, a client message is a dated task, and a person sends it from their own email or
// phone; the deal's link panel shows the body with a Copy button. Only the subject is filled, so the caller need not hold the link (its
// token is shown once and never stored) and the task title never carries it. A claims problem in the staff-typed values comes back
// as the action's failure, before anything is written. After the engine ships, this is where a send is queued
// (its plan's Task 72 changes this body only).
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
  const problem = messageProblems(input.template, input.values)[0];
  if (problem) throw fail(problem);
  const subject = fill(CLIENT_TEMPLATES[input.template].subject, input.values);
  const { error } = await supabase.from("tasks").insert({
    client_id: input.client_id,
    contact_id: input.contact_id,
    opportunity_id: input.opportunity_id,
    title: `Send the client: ${subject}`,
    due_at: input.due_at,
    assignee_user_id: input.assignee_user_id,
  });
  if (error) {
    // Code and message only, as dbFailure logs them (that helper is server-only, see the top of this file).
    console.error("could not add the reminder task", { code: error.code, message: error.message });
    throw fail("Could not add the reminder task. Please try again.");
  }
}
