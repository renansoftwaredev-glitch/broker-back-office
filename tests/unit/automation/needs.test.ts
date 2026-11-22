import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { ACTIONS, TRIGGERS } from "@/lib/automation/catalog";
import { parseDefinition, type WorkflowDefinition, type WorkflowNode, type WorkflowTrigger } from "@/lib/automation/definition";
import { connectionProviders, EMAIL_SENDERS_BUILT, emailReady, emailSenderWait, neededConnectors, type NeedsStatus, placeholderGaps, senderName, workflowHints, workflowNeeds } from "@/lib/automation/needs";
import type { PlaceholderContext } from "@/lib/automation/placeholders";
import { loadAllPacks } from "@/lib/packs/load";

const manual: WorkflowTrigger = { id: "t_manual01", kind: "manual", params: {} };
const def = (nodes: WorkflowNode[], triggers: WorkflowTrigger[] = [manual]): WorkflowDefinition => ({
  schema: 1,
  triggers,
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes,
});
const email = (body: string): WorkflowNode => ({ id: "n_email001", type: "action", kind: "send_email", params: { subject: "Hello", body }, purpose: "transactional" });
const sms: WorkflowNode = { id: "n_text0001", type: "action", kind: "send_sms", params: { body: "On our way" }, purpose: "transactional" };
const task: WorkflowNode = { id: "n_task0001", type: "action", kind: "create_task", params: { title: "Call {{contact.first_name}}" } };
const hook: WorkflowNode = { id: "n_hook0001", type: "action", kind: "webhook.send", params: { endpoint_id: 4, fields: [] } };

const gmail = { email_provider: "gmail", sms_provider: "twilio" };
const ready: NeedsStatus = { email: true, sms: true, sending: gmail, a2p: "approved", payments: true, calendar: true, connected: new Set(["webhooks"]), gaps: [] };
const ctx: PlaceholderContext = {
  client: { name: "Acme Heating", timezone: "America/Chicago", booking_url: null, review_url: "https://g.page/acme" },
  location: { phone: null, address: "1 Main St" },
  contact: null,
  appointment: null,
  invoice: null,
  owner: null,
  drafts: {},
  event: {},
  vars: {},
};

test("a workflow with an email step and no email provider needs Google", () => {
  expect(workflowNeeds(def([email("Thanks for asking")]), { ...ready, email: false })).toEqual(["Connect Google to send email"]);
});

test("with Google connected, Gmail sends (Task 21); a sender not built yet still says so plainly (M1 ruling)", () => {
  const mail = def([email("Thanks for asking")]);
  expect(EMAIL_SENDERS_BUILT.has("gmail")).toBe(true);
  expect(emailReady(gmail, new Set(["google"]))).toBe(true);
  // review M2: Gmail's permission taken away (carry 8b) leaves the connection on, but email cannot go
  expect(emailReady(gmail, new Set(["google"]), false)).toBe(false);
  expect(emailSenderWait(gmail, new Set(["google"]))).toBeNull();
  const microsoftOn = { ...ready, email: false, sending: { email_provider: "microsoft", sms_provider: "twilio" }, connected: new Set(["microsoft"]) };
  expect(workflowNeeds(mail, microsoftOn)).toEqual(["Sending email through Microsoft arrives with a later update"]);
  // not connected: connecting comes first, as before (EN55)
  expect(workflowNeeds(mail, { ...ready, email: false, sending: gmail, connected: new Set() })).toEqual(["Connect Google to send email"]);
  expect(emailSenderWait(gmail, new Set())).toBeNull();
});

test("needs name the email provider the sending settings point at (EN55); texts say texting, never the provider (Task 92-10b, C103)", () => {
  const both = def([email("Hi"), sms]);
  const down = { ...ready, email: false, sms: false };
  expect(workflowNeeds(both, { ...down, sending: { email_provider: "microsoft", sms_provider: "telnyx" } })).toEqual(["Connect Microsoft to send email", "Set up texting for this client"]);
  expect(workflowNeeds(both, { ...down, sending: { email_provider: "resend", sms_provider: "twilio" } })).toEqual(["Connect Resend to send email", "Set up texting for this client"]);
  // GoHighLevel texting is a switch on the client's GHL connection (Task 70)
  expect(workflowNeeds(both, { ...down, sending: { email_provider: "gmail", sms_provider: "ghl" } })).toEqual(["Connect Google to send email", "Turn on GoHighLevel texting"]);
  // no sender chosen yet (no settings at all, or no email sender): there is nothing to connect until one is chosen
  expect(workflowNeeds(both, { ...down, sending: null })).toEqual(["Choose an email sender in the sending settings", "Set up texting for this client"]);
  expect(workflowNeeds(both, { ...down, sending: { email_provider: null, sms_provider: "twilio" } })[0]).toBe("Choose an email sender in the sending settings");
  expect(senderName("sms_provider", { email_provider: null, sms_provider: "ghl" })).toBe("GoHighLevel");
  expect(senderName("email_provider", { email_provider: "gmail", sms_provider: null })).toBe("Google");
  expect(senderName("email_provider", null)).toBeNull();
});

test("an SMS step before A2P approval says texts wait", () => {
  expect(workflowNeeds(def([sms]), { ...ready, a2p: "submitted" })).toEqual(["Texts wait until the texting registration is approved"]);
  expect(workflowNeeds(def([sms]), { ...ready, sms: false, a2p: "not_started" })).toEqual(["Set up texting for this client", "Texts wait until the texting registration is approved"]);
  expect(workflowNeeds(def([email("Hi")]), { ...ready, a2p: "rejected" })).toEqual([]); // no text step, nothing to wait for
});

test("a placeholder that resolves empty for this client becomes a plain step to fix", () => {
  // nested in a branch, with a value per run (contact.first_name) and a value the client has (review link) beside it
  const branch: WorkflowNode = {
    id: "n_branch01",
    type: "if_else",
    branches: [{ label: "Has a phone", when: { any: [{ all: [] }] }, nodes: [email("Call {{business.phone}} or review us at {{business.review_link}}, {{contact.first_name}}")] }],
    else: [{ id: "n_note0001", type: "action", kind: "add_note", params: { text: "Book at {{ business.booking_link }}" } }],
  };
  const gaps = placeholderGaps(def([branch]), ctx);
  expect(gaps).toEqual(["business.phone", "business.booking_link"]);
  expect(workflowNeeds(def([branch]), { ...ready, gaps })).toEqual(["Add the business phone in Settings → Locations", "Add the booking link for this client"]);
  expect(placeholderGaps(def([task]), ctx)).toEqual([]); // a contact's value is filled per run, never a gap
});

test("a workflow with nothing missing is Ready", () => {
  expect(workflowNeeds(def([task, email("Hi"), sms, hook]), ready)).toEqual([]);
  expect(workflowNeeds(def([]), { ...ready, email: false, sms: false, a2p: "not_started", connected: new Set() })).toEqual([]);
});

test("a webhook step or a lead trigger needs a webhook of the client", () => {
  const lead: WorkflowTrigger = { id: "t_lead0001", kind: "lead.received", params: {} };
  expect(neededConnectors(def([hook], [manual, lead]))).toEqual(["webhooks"]);
  expect(workflowNeeds(def([], [lead]), { ...ready, connected: new Set() })).toEqual(["Add a webhook for this client first"]);
});

test("needs are read from every list of the tree, once each", () => {
  const failPath: WorkflowNode = { id: "n_task0002", type: "action", kind: "create_task", params: { title: "x" }, on_fail: { mode: "path", nodes: [sms] } };
  const wait: WorkflowNode = { id: "n_wait0001", type: "wait", wait: { kind: "event", event: "message.replied", on_timeout: [email("a"), { ...email("b"), id: "n_email002" }] }, max_days: 3 };
  expect(neededConnectors(def([failPath, wait])).sort()).toEqual(["email_provider", "sms_provider"]);
});

test("publish names the connections the workflow needs, from the client's sending settings", () => {
  expect(connectionProviders(["email_provider"], null)).toEqual(["google"]);
  expect(connectionProviders(["email_provider", "sms_provider"], { email_provider: "gmail", sms_provider: "twilio" })).toEqual(["google", "twilio"]);
  expect(connectionProviders(["email_provider", "sms_provider"], { email_provider: "microsoft", sms_provider: "ghl" })).toEqual(["ghl", "microsoft"]);
  expect(connectionProviders(["webhooks"], null)).toEqual([]); // a webhook is not a connection
});

// EN63: apply_pack (supabase/migrations/*_pack_template_needs.sql) maps a template's needs by this rule in SQL. apply_pack.test.sql
// asserts the first four cases on installed templates; a change here must change apply_pack too.
test("the providers an installed template's version records are the ones apply_pack's twin computes", () => {
  expect(connectionProviders(["webhooks", "email_provider"], null)).toEqual(["google"]);
  expect(connectionProviders(["sms_provider", "email_provider"], null)).toEqual(["google", "twilio"]);
  expect(connectionProviders(["webhooks", "email_provider"], { email_provider: "microsoft", sms_provider: "telnyx" })).toEqual(["microsoft"]);
  expect(connectionProviders(["sms_provider", "email_provider"], { email_provider: "microsoft", sms_provider: "telnyx" })).toEqual(["microsoft", "telnyx"]);
  expect(connectionProviders(["payment_provider", "calendar_provider", "core"], null)).toEqual([]);
});

// Task 84b (I16, EN150): documents are signed in the app itself, so nothing needs an outside e-sign provider
test("no workflow needs an e-sign provider", () => {
  expect(ACTIONS.filter((spec) => (spec.needs as string | undefined) === "esign_provider")).toEqual([]);
  for (const kind of ["document.sent", "document.viewed", "document.signed"]) expect(TRIGGERS.find((spec) => spec.kind === kind)?.connector, kind).toBe("core");
  expect(readFileSync("src/lib/automation/registry.ts", "utf8")).not.toMatch(/esign/);
  expect(readFileSync("src/lib/automation/needs.ts", "utf8")).not.toMatch(/esign/);
});

test("the tracked review link (Task 21) needs the client's review link", () => {
  expect(placeholderGaps(def([email("Tell us: {{review.link}}")]), { ...ctx, client: { ...ctx.client, review_url: null } })).toEqual(["business.review_link"]);
  expect(placeholderGaps(def([email("Tell us: {{review.link}}")]), { ...ctx, client: { ...ctx.client, review_url: "https://g.page/r/x" } })).toEqual([]);
});

// Task 30: a text with an email fallback needs an email sender too, its fallback's values count as the text's do, and until texts can go
// the list says email goes in their place (gate 5 refuses a text until A2P is approved on the texting provider, and the step sends its email)
test("a text with an email fallback also needs email, reads the fallback's values, and says email goes until texts can", () => {
  const both: WorkflowNode = {
    id: "n_text0002",
    type: "action",
    kind: "send_sms",
    params: { body: "On our way", email_fallback: { subject: "On our way", body: "Call {{business.phone}}" } },
    purpose: "transactional",
  };
  expect(neededConnectors(def([both]))).toEqual(["sms_provider", "email_provider"]);
  expect(connectionProviders(neededConnectors(def([both])), gmail)).toEqual(["google", "twilio"]);
  expect(placeholderGaps(def([both]), ctx)).toEqual(["business.phone"]);
  expect(workflowNeeds(def([both]), { ...ready, sms: false, a2p: "not_started" })).toEqual(["Set up texting for this client (email goes until then)", "Texts go by email until the texting registration is approved"]);
  // one text without a fallback keeps the plain words
  expect(workflowNeeds(def([both, sms]), { ...ready, sms: false, a2p: "not_started" })).toEqual(["Set up texting for this client", "Texts wait until the texting registration is approved"]);
});

// Task C200 fix round 1 (I1, EN422, C203): a text that follows its own email (the same message, sent at once; Task 100b) carries no email
// fallback, and its email has already gone, so it counts as going by email too. Appointment reminders' confirmation text follows its email.
test("a text right after its own email counts as going by email: Appointment reminders says email goes until texting is approved", () => {
  const followed = def([email("On our way"), sms]);
  expect(workflowNeeds(followed, { ...ready, sms: false, a2p: "not_started" })).toEqual(["Set up texting for this client (email goes until then)", "Texts go by email until the texting registration is approved"]);
  // the email in another list (a branch before it) does not count: that text has no email of its own
  const branch: WorkflowNode = { id: "n_branch02", type: "if_else", branches: [{ label: "Has an email", when: { any: [{ all: [] }] }, nodes: [email("Hi")] }], else: [] };
  expect(workflowNeeds(def([branch, sms]), { ...ready, sms: false, a2p: "not_started" })).toEqual(["Set up texting for this client", "Texts wait until the texting registration is approved"]);
  const parsed = parseDefinition(loadAllPacks().find((p) => p.key === "hvac")!.workflows!.appointment_reminders!.definition, "strict");
  if (!parsed.ok) throw new Error("appointment_reminders does not parse");
  // a client with no texting yet
  expect(workflowNeeds(parsed.def, { ...ready, sms: false, a2p: "not_started" })).toEqual(["Set up texting for this client (email goes until then)", "Texts go by email until the texting registration is approved"]);
  // texting set up, the registration not approved yet
  expect(workflowNeeds(parsed.def, { ...ready, a2p: "submitted" })).toEqual(["Texts go by email until the texting registration is approved"]);
});

// Task 30 fix round 1 (M2): once A2P is approved a text without a connection does not go by email (it fails at the sender), so the
// "until then" is left out
test("with A2P approved, a lost texting connection says only what to connect", () => {
  const both: WorkflowNode = { id: "n_text0002", type: "action", kind: "send_sms", params: { body: "Hi", email_fallback: { subject: "Hi", body: "Hi" } }, purpose: "transactional" };
  expect(workflowNeeds(def([both]), { ...ready, sms: false, a2p: "approved" })).toEqual(["Set up texting for this client"]);
});

// Task 30 fix round 1 (M1): a status-only client (funding, credit repair) sends only status, document, stip and appointment texts (gate
// 2a); any other text always goes by email. Ruling EN962 (F2-N): credit repair texts through GoHighLevel only (ghlOnly); funding may use
// Twilio too, so it is told what its own sending settings name
test("a status-only client is told to turn on GoHighLevel texting, and a text gate 2a refuses goes by email", () => {
  const lead: WorkflowNode = { id: "n_text0003", type: "action", kind: "send_sms", params: { body: "Hi", email_fallback: { subject: "Hi", body: "Hi" } }, purpose: "transactional" };
  const visit: WorkflowNode = { ...lead, id: "n_text0004", content_class: "appointment" } as WorkflowNode;
  const ask: WorkflowNode = { ...lead, id: "n_text0005", purpose: "marketing" } as WorkflowNode;
  const credit = { ...ready, sms: false, a2p: "not_started", statusOnly: true, ghlOnly: true };
  expect(workflowNeeds(def([lead]), credit)).toEqual(["This text goes by email"]);
  expect(workflowNeeds(def([lead, ask]), credit)).toEqual(["These texts go by email"]);
  expect(workflowNeeds(def([visit, ask]), credit)).toEqual(["Turn on GoHighLevel texting (email goes until then)", "Texts go by email until the texting registration is approved", "This text goes by email"]);
  expect(workflowNeeds(def([visit]), { ...credit, sms: true, a2p: "approved" })).toEqual([]);
  // one it refuses with no email fallback: the plain rule
  expect(workflowNeeds(def([sms]), credit)).toEqual(["Only status, document, stip and appointment texts go to this client's customers"]);
  // EN962 and fix round 1 (review I3): a funding workflow's texts never go, whatever is connected (only queued status updates and
  // appointment reminders text there, F1-1), so no line asks to set texting up
  const funding = { ...credit, ghlOnly: false, funding: true, sending: { email_provider: "gmail", sms_provider: "twilio" } };
  expect(workflowNeeds(def([visit, ask]), funding)).toEqual(["These texts go by email"]);
  expect(workflowNeeds(def([visit]), { ...funding, sms: true, a2p: "approved" })).toEqual(["This text goes by email"]);
  expect(workflowNeeds(def([sms]), funding)).toEqual(["Workflow texts never go to funding customers. Give each text an email."]);
});

// Task F2-P (Ruling EN970): our own agency's funding client (ownFunding) sends its workflow's own texts, transactional with a message type, to
// contacts with a deal who agreed to texts, through the offer check; marketing and untyped texts still go by email. The hint says so
test("our funding client's workflow texts go under the status-only rule, with the funding hint", () => {
  const lead: WorkflowNode = { id: "n_text0006", type: "action", kind: "send_sms", params: { body: "Hi" }, purpose: "transactional" };
  const visit: WorkflowNode = { ...lead, id: "n_text0007", content_class: "status" } as WorkflowNode;
  const ask: WorkflowNode = { ...lead, id: "n_text0008", purpose: "marketing", content_class: "status" } as WorkflowNode;
  const ours = { ...ready, statusOnly: true, ghlOnly: false, funding: false, ownFunding: true };
  expect(workflowNeeds(def([visit]), ours)).toEqual([]);
  expect(workflowNeeds(def([visit]), { ...ours, sms: false })).toEqual(["Set up texting for this client"]);
  expect(workflowNeeds(def([visit, ask]), ours)).toEqual(["Only status, document, stip and appointment texts go to this client's customers"]);
  expect(workflowNeeds(def([lead]), ours)).toEqual(["Only status, document, stip and appointment texts go to this client's customers"]);
  const hint = "Funding texts go only to contacts with a deal who agreed to texts, and never with offers or amounts.";
  expect(workflowHints(def([visit]), ours)).toEqual([hint]);
  expect(workflowHints(def([email("Hi")]), ours)).toEqual([]);
  expect(workflowHints(def([visit]), { ...ready, statusOnly: true, funding: true })).toEqual([]);
});

// Task 36: "Send an estimate" needs the sender of the channel it names
test("an estimate step needs the email sender, or the text sender when it texts", () => {
  const estimate = (channel: "email" | "sms"): WorkflowNode => ({ id: `n_est${channel}01`, type: "action", kind: "estimate.send", params: { channel }, purpose: "transactional" });
  expect(neededConnectors(def([estimate("email")]))).toEqual(["email_provider"]);
  expect(neededConnectors(def([estimate("sms")]))).toEqual(["sms_provider"]);
});
