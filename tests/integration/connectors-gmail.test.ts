// Email through the client's own Gmail, end to end against the local Supabase and a mock of Google and Gmail (engine Task 21): Connect
// Google (the account's address saved at connect, EN96; Gmail chosen as the sender), sends from the engine with no sender handed in (the
// client's own, as production), the unsubscribe and review links, the daily "Workflow failing" alert through the engine route, staff
// notices, and the timeline. Nothing reaches Google: GOOGLE_BASE_URL points at the mock for the whole file; LINK_TOKEN_SECRET is this
// file's own (never .env.local's).
import { createHash, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown, redirectedTo: null as string | null, after: [] as Promise<unknown>[] }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    session.redirectedTo = url;
    throw new Error("NEXT_REDIRECT");
  },
}));
// spec section 13: the kick runs its tick after the answer; here at once, and the test waits for it
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => void session.after.push(Promise.resolve().then(task)),
}));

import { POST as engineRoute } from "@/app/api/engine/route";
import { POST as hookRoute } from "@/app/api/hooks/in/[publicId]/route";
import { GET as googleCallback } from "@/app/api/oauth/google/callback/route";
import { GET as reviewGet } from "@/app/(public)/r/[token]/route";
import { GET as unsubscribeGet, POST as unsubscribePost } from "@/app/(public)/u/[token]/route";
import { ConnectionsPanel } from "@/components/connections-panel";
import { Timeline } from "@/components/contact-sections";
import { startGoogleConnect } from "@/lib/actions/connections";
import type { WorkflowDefinition, WorkflowNode } from "@/lib/automation/definition";
import { signStandardWebhook } from "@/lib/automation/webhooks";
import { timelineMessages } from "@/lib/data/load";
import type { Json, TablesInsert } from "@/lib/database.types";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";
import { type GmailMock, startGmailMock } from "./mocks/gmail";

const admin = localAdmin();
const APP = "http://app.example.test";
const CLIENT_ID = "integration-gmail-client";
const CLIENT_SECRET = "integration-gmail-secret";
const LINK_SECRET = "integration-gmail-link-secret-0123456789";
const ACCOUNT = "front.desk@client.example.test";
let fx: Fixture;
let owner: Member;
let adminMember: Member;
let staff: Member;
let gmail: GmailMock;
let logged: unknown[][] = [];

const emailOf = async (member: Member) => (await admin.auth.admin.getUserById(member.id)).data.user!.email!;

async function client(name: string, values: Partial<TablesInsert<"clients">> = {}): Promise<number> {
  return ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: "America/New_York", ...values }).select("id").single(), "make a client").id;
}
async function contact(clientId: number, values: Partial<TablesInsert<"contacts">> = {}): Promise<number> {
  return ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", email: "ana@example.test", ...values }).select("id").single(), "make a contact").id;
}
async function consent(clientId: number, contactId: number, purpose: "marketing" | "transactional", status: "granted" | "revoked" = "granted") {
  ok(await admin.from("consents").insert({ client_id: clientId, contact_id: contactId, channel: "email", purpose, status, source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() }).select("id"), "record consent");
}

// Connect Google as the owner, through the app's own action, the mock's sign-in page and the callback.
async function connectGoogle(clientId: number): Promise<string> {
  session.client = owner.client;
  session.redirectedTo = null;
  const refused = await startGoogleConnect({ client_id: clientId, scopes: ["gmail", "calendar"] }).catch((error: Error) => {
    if (error.message !== "NEXT_REDIRECT") throw error;
    return null;
  });
  if (refused) throw new Error(`Connect Google was refused: ${JSON.stringify(refused)}`);
  const back = (await fetch(session.redirectedTo!, { redirect: "manual" })).headers.get("location")!;
  const response = await googleCallback(new NextRequest(back));
  const to = new URL(response.headers.get("location")!);
  return to.pathname + to.search;
}
// A client whose Google is connected with Gmail allowed: its email goes through Gmail with no sender handed in.
async function gmailClient(name: string, values: Partial<TablesInsert<"clients">> = {}): Promise<number> {
  const id = await client(name, values);
  expect(await connectGoogle(id)).toBe(`/clients/${id}/settings/connections?connected=google`);
  return id;
}

const flow = (nodes: WorkflowNode[], extra: Partial<WorkflowDefinition> = {}): WorkflowDefinition => ({
  schema: 1,
  triggers: [{ id: "t_created1", kind: "contact.created", params: {} }],
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes,
  ...extra,
});
const mail = (id: string, subject: string, body: string, purpose: "marketing" | "transactional" = "transactional"): WorkflowNode => ({
  id,
  type: "action",
  kind: "send_email",
  params: { subject, body },
  purpose,
});
const runOf = async (workflowId: number) =>
  ok(await admin.from("enrollments").select("id, status, error_code, wait, next_run_at").eq("workflow_id", workflowId).order("id").limit(1).single(), "read the run");
const messagesOf = async (clientId: number) =>
  ok(await admin.from("messages").select("id, channel, purpose, status, provider, subject, body, contact_id").eq("client_id", clientId).order("id"), "read the messages");
const connectionOf = async (clientId: number) =>
  ok(await admin.from("connections").select("status, last_error_code, scopes, account_ref").eq("client_id", clientId).eq("provider", "google").single(), "read the connection");
const header = (sent: GmailMock["sent"][number], name: string) => sent.headers.filter(([key]) => key.toLowerCase() === name.toLowerCase()).map(([, value]) => value);
const tokenOf = (url: string) => url.slice(url.lastIndexOf("/") + 1);
const routeArgs = (token: string) => ({ params: Promise.resolve({ token }) });

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("GOOGLE_CLIENT_ID", CLIENT_ID);
  vi.stubEnv("GOOGLE_CLIENT_SECRET", CLIENT_SECRET);
  vi.stubEnv("LINK_TOKEN_SECRET", LINK_SECRET);
  gmail = await startGmailMock({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
  gmail.accountEmail = ACCOUNT;
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  adminMember = await fx.member("admin");
  staff = await fx.member("staff");
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
beforeEach(() => {
  gmail.sent.length = 0;
  gmail.failNext.length = 0;
  gmail.consent = "allow";
  gmail.grant = null;
  session.after = [];
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  vi.restoreAllMocks();
  // no log line names a token, an address or Google's words: codes and ids only (carry 8)
  const text = JSON.stringify(logged);
  for (const secret of [...gmail.refreshTokens, ...gmail.accessTokens, CLIENT_SECRET, LINK_SECRET, ACCOUNT, "ana@example.test"]) expect(text).not.toContain(secret);
  expect(text).not.toMatch(/\/[ur]\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}/);
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await gmail.close();
  vi.unstubAllEnvs();
});

test("speed-to-lead from a signed webhook: email within the kick", async () => {
  const c = await gmailClient("Speed");
  // EN96 and the default sender: the account's address is saved, and Gmail became the client's email sender at connect
  expect(await connectionOf(c)).toMatchObject({ status: "connected", account_ref: ACCOUNT });
  expect(ok(await admin.from("messaging_settings").select("email_provider").eq("client_id", c).single(), "read the settings").email_provider).toBe("gmail");
  const [endpoint] = ok(await owner.client.rpc("webhook_endpoint_create", { p_client_id: c, p_direction: "in", p_name: "Site form", p_preset: "generic" }), "make an endpoint");
  ok(
    await admin.from("webhook_endpoints").update({ mapping: { fields: { first_name: "first_name", email: "email" } } as unknown as NonNullable<Json> }).eq("id", endpoint!.id).select("id"),
    "map the form",
  );
  await publishWorkflow(fx, { id: c }, flow([mail("n_mail0001", "Thanks, {{contact.first_name}}", "We got your request. {{business.name}} will call you shortly.")], {
    triggers: [{ id: "t_lead0001", kind: "lead.received", params: {} }],
  }));

  const body = JSON.stringify({ first_name: "Lia", email: "lia@example.test" });
  const ts = Math.floor(Date.now() / 1000);
  const response = await hookRoute(
    new Request(`http://localhost/api/hooks/in/${endpoint!.public_id}`, {
      method: "POST",
      headers: { "content-type": "application/json", "webhook-id": "msg_speed", "webhook-timestamp": String(ts), "webhook-signature": signStandardWebhook(endpoint!.secret, "msg_speed", ts, body) },
      body,
    }) as never,
    { params: Promise.resolve({ publicId: endpoint!.public_id! }) },
  );
  expect(response.status).toBeLessThan(300);
  expect(session.after).toHaveLength(1); // the kick
  await Promise.all(session.after);

  expect(gmail.sent).toHaveLength(1);
  const [sent] = gmail.sent;
  expect([sent!.from, sent!.to, sent!.subject]).toEqual([ACCOUNT, "lia@example.test", "Thanks, Lia"]);
  expect(sent!.body).toMatch(/^We got your request\. Speed [0-9a-f]{6} will call you shortly\.$/);
  expect(header(sent!, "List-Unsubscribe")).toEqual([]); // transactional: no unsubscribe pair
  expect(await messagesOf(c)).toMatchObject([{ channel: "email", purpose: "transactional", status: "sent", provider: "gmail" }]);
});

test("one-click unsubscribe revokes marketing email consent and the next marketing email is blocked", async () => {
  const c = await gmailClient("Offers");
  const def = flow([
    mail("n_mail0001", "Spring offer", "20% off this week.", "marketing"),
    { id: "n_wait0001", type: "wait", wait: { kind: "duration", minutes: 60 }, max_days: 30 },
    mail("n_mail0002", "Last day", "The offer ends today.", "marketing"),
  ]);
  const { workflowId } = await publishWorkflow(fx, { id: c }, def);
  const k = await contact(c);
  await consent(c, k, "marketing");
  await tick();

  expect(gmail.sent).toHaveLength(1);
  const [sent] = gmail.sent;
  const [listed] = header(sent!, "List-Unsubscribe");
  const url = /^<(.+)>$/.exec(listed!)![1]!;
  expect(url).toMatch(new RegExp(`^${APP}/u/[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]{43}$`));
  expect(header(sent!, "List-Unsubscribe-Post")).toEqual(["List-Unsubscribe=One-Click"]);
  expect(sent!.body).toBe(`20% off this week.\r\n\r\nUnsubscribe: ${url}`);
  // the stored copy keeps no live link (EN95), and the address holds the token only
  expect((await messagesOf(c))[0]!.body).toBe("20% off this week.\n\nUnsubscribe: [unsubscribe link]");
  expect(decodeURIComponent(url)).not.toMatch(/ana|@|Ana/);

  // a scanner's GET changes nothing
  const page = await unsubscribeGet(new Request(url), routeArgs(tokenOf(url)));
  expect(page.status).toBe(200);
  expect(page.headers.get("cache-control")).toBe("no-store");
  expect(page.headers.get("x-robots-tag")).toBe("noindex");
  expect(await page.text()).toContain("Stop marketing email from Offers ");
  const revoked = async () => ok(await admin.from("consents").select("status, source").eq("contact_id", k).eq("purpose", "marketing").eq("status", "revoked"), "read consents");
  expect(await revoked()).toEqual([]);

  // the mailbox's one-click POST (RFC 8058), then the page's button, then multipart: one revoked consent, 200 each time, no redirect
  const oneClick = await unsubscribePost(
    new Request(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" }),
    routeArgs(tokenOf(url)),
  );
  expect([oneClick.status, oneClick.headers.get("location")]).toEqual([200, null]);
  expect(await oneClick.text()).toContain("You are unsubscribed.");
  const form = new FormData();
  form.set("List-Unsubscribe", "One-Click");
  for (const again of [new Request(url, { method: "POST" }), new Request(url, { method: "POST", body: form })]) {
    expect((await unsubscribePost(again, routeArgs(tokenOf(url)))).status).toBe(200);
  }
  // fix round 1, M3: a chunked POST with no Content-Length is answered after at most 4096 bytes of its body. The stream ends after 4 MB
  // (a hard bound: an unbounded read of an endless stream exhausted the PC's memory), so a full read shows as 64 pulls, not a crash.
  let pulled = 0;
  const big = new ReadableStream({
    pull(controller) {
      pulled += 1;
      if (pulled > 64) controller.close();
      else controller.enqueue(new Uint8Array(65_536));
    },
  });
  const chunked = await unsubscribePost(new Request(url, { method: "POST", body: big, duplex: "half" } as RequestInit), routeArgs(tokenOf(url)));
  expect([chunked.status, await chunked.text()]).toEqual([200, expect.stringContaining("You are unsubscribed.")]);
  expect(pulled).toBeLessThanOrEqual(2); // the stream's own first pull and the one refill after the bounded read, never the whole body
  expect(await revoked()).toEqual([{ status: "revoked", source: "unsubscribe_link" }]);
  // and no Do not disturb switch (EN129: the link covers marketing email only)
  expect(ok(await admin.from("contact_dnd").select("channel, source").eq("contact_id", k), "read the switches")).toEqual([]);

  // the second marketing email meets the gate: opted out, nothing sent, the run goes on
  const run = await runOf(workflowId);
  const past = new Date(Date.now() - 1_000).toISOString();
  ok(await admin.from("enrollments").update({ next_run_at: past, wait: { node: "n_wait0001", until: past } }).eq("id", run.id).select("id"), "end the wait");
  await tick();
  expect(gmail.sent).toHaveLength(1);
  expect((await runOf(workflowId)).status).toBe("completed");
  const blocked = ok(await admin.from("enrollment_events").select("reason_code").eq("enrollment_id", run.id).eq("kind", "blocked"), "read the history");
  expect(blocked).toEqual([{ reason_code: "OPTED_OUT" }]);

  // a member cannot undo it (carry 4), and a token of another kind or a broken one is the same 404
  const regrant = await owner.client.from("consents").insert({ client_id: c, contact_id: k, channel: "email", purpose: "marketing", status: "granted", source: "phone" });
  expect(regrant.error?.code).toBe("EN005");
  for (const bad of [tokenOf(url).replace(/.$/, (ch) => (ch === "A" ? "B" : "A")), "x.y"]) {
    const answer = await unsubscribePost(new Request(`${APP}/u/${bad}`, { method: "POST" }), routeArgs(bad));
    expect([answer.status, await answer.text()]).toEqual([404, "This link is no longer active."]);
  }
});

test("the review link records a click, redirects, and ends a review request on its goal", async () => {
  const c = await gmailClient("Reviews", { review_url: "https://g.page/r/example-review" });
  const def = flow(
    [
      mail("n_mail0001", "How did we do?", "Tell us here: {{review.link}}"),
      { id: "n_wait0001", type: "wait", wait: { kind: "duration", minutes: 3 * 1_440 }, max_days: 30 },
      mail("n_mail0002", "A reminder", "Tell us here: {{review.link}}"),
    ],
    { goals: [{ on: "link.clicked", then: { exit: true } }] },
  );
  const { workflowId } = await publishWorkflow(fx, { id: c }, def);
  await contact(c);
  await tick();

  expect(gmail.sent).toHaveLength(1);
  const url = /Tell us here: (\S+)$/.exec(gmail.sent[0]!.body)![1]!;
  expect(url).toMatch(new RegExp(`^${APP}/r/[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]{43}$`));
  expect((await messagesOf(c))[0]!.body).toBe("Tell us here: [review link]");

  for (let i = 0; i < 2; i++) {
    const response = await reviewGet(new Request(url), routeArgs(tokenOf(url)));
    expect([response.status, response.headers.get("location"), response.headers.get("cache-control"), response.headers.get("x-robots-tag")]).toEqual([
      302,
      "https://g.page/r/example-review",
      "no-store",
      "noindex",
    ]);
  }
  expect(fx.automationEvents({ id: c }, "link.clicked")).toBe(1); // once a day per link
  // fix round 1, M4: the dedupe key is the token's SHA-256 and the client's date; the live token is stored nowhere
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const stored = fx.automationEventRows({ id: c });
  expect(stored.filter((e) => e.kind === "link.clicked").map((e) => [e.source, e.external_id])).toEqual([
    ["link", `${createHash("sha256").update(tokenOf(url)).digest("hex")}:${day}`],
  ]);
  expect(JSON.stringify(stored)).not.toContain(tokenOf(url));

  await tick();
  const run = await runOf(workflowId);
  expect([run.status, run.error_code]).toEqual(["exited", "GOAL"]);
  expect(gmail.sent).toHaveLength(1);

  // without an https review page, or with a broken token, the link is no longer active
  ok(await admin.from("clients").update({ review_url: null }).eq("id", c).select("id"), "clear the review link");
  for (const token of [tokenOf(url), "x.y"]) {
    const response = await reviewGet(new Request(`${APP}/r/${token}`), routeArgs(token));
    expect([response.status, await response.text()]).toEqual([404, "This link is no longer active."]);
  }
});

test("a failing workflow sends its owners one alert a day", async () => {
  const alerts = await gmailClient("Agency desk");
  // the owner chooses the client whose email sends agency alerts (an admin cannot)
  expect((await adminMember.client.rpc("agency_set_alert_client", { p_client_id: alerts })).error?.code).toBe("CR007");
  expect((await owner.client.rpc("agency_set_alert_client", { p_client_id: alerts })).error).toBeNull();
  const c = await client("Plumbing");
  const { workflowId, versionId } = await publishWorkflow(fx, { id: c }, flow([{ id: "n_tag0001", type: "action", kind: "add_tag", params: { tag: "x" } }]));
  const k = await contact(c, { first_name: "Zed", email: "zed@example.test" });
  ok(
    await admin.from("enrollments").insert({ client_id: c, workflow_id: workflowId, version_id: versionId, subject_type: "contact", subject_id: k, contact_id: k, status: "failed", error_code: "NOT_BUILT" }).select("id"),
    "a failed run",
  );
  vi.stubEnv("WORKER_SECRET", "engine-secret-for-gmail-tests-0123");
  const tickRoute = () => engineRoute(new Request("http://localhost/api/engine", { method: "POST", headers: { Authorization: "Bearer engine-secret-for-gmail-tests-0123" } }));

  // two ticks that overlap (pg_cron every 30 s, a 35 s budget) send it once (fix round 1, I1: the mark is a claim)
  expect((await Promise.all([tickRoute(), tickRoute()])).map((r) => r.status)).toEqual([200, 200]);
  const ours = gmail.sent.filter((s) => s.subject.startsWith("Workflow failing"));
  expect(ours.map((s) => s.to).sort()).toEqual([await emailOf(owner), await emailOf(adminMember)].sort()); // never staff
  for (const sent of ours) {
    expect(sent.from).toBe(ACCOUNT);
    expect(sent.subject).toMatch(/^Workflow failing: "Test workflow" for Plumbing [0-9a-f]{6}$/);
    expect(sent.body).toContain(`See its run log: ${APP}/clients/${c}/workflows/${workflowId}/runs`);
    expect(sent.body).not.toMatch(/Zed|zed@/); // no contact data
  }
  expect(await emailOf(staff)).not.toBe(ours[0]!.to);
  expect((await tickRoute()).status).toBe(200);
  expect(gmail.sent.filter((s) => s.subject.startsWith("Workflow failing"))).toHaveLength(2); // at most one a day
});

test("the alert phase starts no new alert once the tick's budget is spent (fix round 1, I1)", async () => {
  const alerts = await gmailClient("Agency desk");
  expect((await owner.client.rpc("agency_set_alert_client", { p_client_id: alerts })).error).toBeNull();
  const c = await client("Two broken");
  for (const name of ["First", "Second"]) {
    const { workflowId, versionId } = await publishWorkflow(fx, { id: c }, flow([{ id: "n_tag0001", type: "action", kind: "add_tag", params: { tag: "x" } }]));
    ok(await admin.from("workflows").update({ name }).eq("id", workflowId).select("id"), "name it");
    ok(await admin.from("enrollments").insert({ client_id: c, workflow_id: workflowId, version_id: versionId, subject_type: "client", subject_id: c, status: "failed", error_code: "NOT_BUILT" }).select("id"), "a failed run");
  }
  const asked: string[][] = [];
  // the addresses arrive after the budget is gone: the first alert finishes, no second one starts
  const slow = async (ids: string[]) => {
    asked.push(ids);
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    return [await emailOf(owner)];
  };
  await tick({ budgetMs: 2_000, alertEmails: slow });
  expect(asked).toHaveLength(1);
  expect(gmail.sent.filter((s) => s.subject.startsWith("Workflow failing"))).toHaveLength(1);
});

test("a revoked Google token marks the connection invalid and holds the step", async () => {
  const c = await gmailClient("Revoked");
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([mail("n_mail0001", "Your visit", "See you soon.")]));
  await contact(c);
  const secret = ok(await admin.rpc("connection_secret_read", { p_client_id: c, p_name: `conn_google_${c}` }), "read the token");
  gmail.revoke(secret);
  const requests = gmail.requests;
  await tick();
  const run = await runOf(workflowId);
  expect([run.status, run.error_code, (run.wait as { provider?: string }).provider]).toEqual(["active", "CONNECTION_INVALID", "google"]);
  expect(await connectionOf(c)).toMatchObject({ status: "invalid", last_error_code: "GOOGLE_AUTH_REVOKED" });
  expect(gmail.requests).toBe(requests); // nothing reached Gmail
  expect(gmail.sent).toEqual([]);
  // the card says it plainly
  const card = renderToStaticMarkup(ConnectionsPanel({ facts: { connections: [{ provider: "google", status: "invalid", last_error_code: "GOOGLE_AUTH_REVOKED", scopes: [] }], endpoints: [] }, clientId: c, admin: false }));
  expect(card).toContain("Google stopped this connection. Connect again.");

  // Gmail itself refuses the access token (401): the same hold, but only Gmail's permission goes; the connection, and with it Calendar,
  // stays on (carry 8b, Task 22)
  expect(await connectGoogle(c)).toBe(`/clients/${c}/settings/connections?connected=google`);
  gmail.failNext.push({ status: 401, body: { error: { code: 401, message: "Request had invalid authentication credentials.", errors: [{ reason: "authError" }] } } });
  ok(await admin.from("enrollments").update({ next_run_at: new Date(Date.now() - 1_000).toISOString() }).eq("id", run.id).select("id"), "wake the run");
  await tick();
  expect(await connectionOf(c)).toMatchObject({ status: "connected", last_error_code: "GMAIL_HTTP_401", scopes: ["https://www.googleapis.com/auth/calendar.events"] });
  expect((await runOf(workflowId)).error_code).toBe("CONNECTION_INVALID");
  expect(gmail.sent).toEqual([]);

  // connected without the Gmail permission: held too, the connection stays on, and the card asks for it
  gmail.grant = ["https://www.googleapis.com/auth/calendar.events", "openid", "email"];
  gmail.newAccount();
  expect(await connectGoogle(c)).toBe(`/clients/${c}/settings/connections?connected=google`);
  ok(await admin.from("enrollments").update({ next_run_at: new Date(Date.now() - 1_000).toISOString() }).eq("id", run.id).select("id"), "wake the run");
  await tick();
  expect(await connectionOf(c)).toMatchObject({ status: "connected", last_error_code: "GMAIL_SCOPE_MISSING" });
  expect((await runOf(workflowId)).error_code).toBe("CONNECTION_INVALID");
  const scopeCard = renderToStaticMarkup(
    ConnectionsPanel({ facts: { connections: [{ provider: "google", status: "connected", scopes: ["https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/calendar.events.freebusy"] }], endpoints: [] }, clientId: c, admin: false }),
  );
  expect(scopeCard).toContain("Not allowed: send email from Gmail. Connect Google again to allow it.");
  expect(gmail.sent).toEqual([]);
});

test("Gmail's daily limit holds the step until the client's next day; the connection stays", async () => {
  const c = await gmailClient("Busy");
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([mail("n_mail0001", "Your visit", "See you soon.")]));
  await contact(c);
  gmail.failNext.push({ status: 403, body: { error: { code: 403, message: "Daily Limit Exceeded", errors: [{ domain: "usageLimits", reason: "dailyLimitExceeded" }] } } });
  await tick();
  const run = await runOf(workflowId);
  expect([run.status, run.error_code]).toEqual(["active", "GMAIL_DAILY_LIMIT"]);
  const nextDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(Date.parse(run.next_run_at!)));
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  expect(nextDay > today).toBe(true);
  expect(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "numeric", hourCycle: "h23" }).format(new Date(Date.parse(run.next_run_at!)))).toBe("00:00");
  expect(await connectionOf(c)).toMatchObject({ status: "connected" });
});

test("a staff notice makes a task and emails the owners and admins, never held by the client's sending rules", async () => {
  const c = await gmailClient("Notices");
  // every customer message of this client is held (counsel), and today is a closed day: neither touches a staff notice
  ok(await admin.from("messaging_settings").update({ holds: { all: true, workflows: [] } }).eq("client_id", c).select("client_id"), "hold everything");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  ok(await admin.from("client_closed_days").insert({ client_id: c, starts_on: today, ends_on: today, label: "Closed" }).select("id"), "close today");
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([{ id: "n_note0001", type: "action", kind: "internal_notice", params: { to: "owners_and_admins" } }]));
  const k = await contact(c);
  await tick();

  expect((await runOf(workflowId)).status).toBe("completed");
  expect(gmail.sent.map((s) => s.to).sort()).toEqual([await emailOf(owner), await emailOf(adminMember)].sort());
  expect(gmail.sent[0]).toMatchObject({ from: ACCOUNT, subject: 'Notice from the workflow "Test workflow"' });
  expect(gmail.sent[0]!.body).toContain(`Open it: ${APP}/clients/${c}/contacts/${k}`);
  expect(ok(await admin.from("tasks").select("title, contact_id, assignee_user_id").eq("client_id", c), "read the tasks")).toEqual([
    { title: 'Follow up: the workflow "Test workflow" asked the team', contact_id: k, assignee_user_id: null },
  ]);
  expect(await messagesOf(c)).toMatchObject([{ channel: "email", purpose: "internal", status: "sent", contact_id: null }]);

  // no email sender: the task alone
  const quiet = await client("No sender");
  const { workflowId: alone } = await publishWorkflow(fx, { id: quiet }, flow([{ id: "n_note0001", type: "action", kind: "internal_notice", params: { to: "owners_and_admins" } }]));
  await contact(quiet);
  gmail.sent.length = 0;
  await tick();
  expect((await runOf(alone)).status).toBe("completed");
  expect(gmail.sent).toEqual([]);
  expect(ok(await admin.from("tasks").select("title").eq("client_id", quiet), "read the tasks")).toHaveLength(1);
  expect(await messagesOf(quiet)).toEqual([]);
});

test("a funding client's marketing email is blocked as the gate already rules", async () => {
  const c = await gmailClient("Funding", { pack_key: "funding" });
  // Ruling EN657: with the business address on its broker profile (F1-1's footer), so the send gate decides
  ok(await admin.from("broker_profiles").insert({ client_id: c, legal_name: "Funding LLC", address: "100 Example St, Orlando, FL 32801" }).select("id"), "save the broker profile");
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([mail("n_mail0001", "News", "Our newsletter is out.", "marketing")]));
  await contact(c); // no marketing consent
  await tick();
  expect(gmail.sent).toEqual([]);
  const run = await runOf(workflowId);
  const blocked = ok(await admin.from("enrollment_events").select("reason_code").eq("enrollment_id", run.id).eq("kind", "blocked"), "read the history");
  expect(blocked).toEqual([{ reason_code: "NO_CONSENT" }]);
  expect(ok(await admin.from("tasks").select("title").eq("client_id", c), "read the tasks")).toEqual([{ title: "Email not sent: no email consent. Contact them another way." }]);
});

// Ruling EN657 (F1-1, funding spec §9, I7): with no business address on its broker profile, a funding client's marketing email is refused
// with FN001 before the gate, consent and all; nothing is sent and the step fails into its task
test("a funding client's marketing email with no business address is refused with FN001 and nothing is sent", async () => {
  const c = await gmailClient("Funding no address", { pack_key: "funding" });
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([mail("n_mail0001", "News", "Our newsletter is out.", "marketing")]));
  const k = await contact(c);
  await consent(c, k, "marketing");
  await tick();
  expect(gmail.sent).toEqual([]);
  expect(await messagesOf(c)).toEqual([]);
  const run = await runOf(workflowId);
  const lines = ok(await admin.from("enrollment_events").select("kind, reason_code").eq("enrollment_id", run.id).in("kind", ["blocked", "step_failed"]), "read the history");
  expect(lines).toEqual([{ kind: "step_failed", reason_code: "FN001" }]);
  expect(ok(await admin.from("tasks").select("title").eq("client_id", c), "read the tasks")).toEqual([
    { title: "Email not sent: the business address is missing from Broker profile, and funding marketing emails must show it. Contact them another way." },
  ]);
});

test("without the link secret a marketing email fails closed and the links answer as dead", async () => {
  const c = await gmailClient("No secret");
  const { workflowId } = await publishWorkflow(fx, { id: c }, flow([mail("n_mail0001", "Spring offer", "20% off.", "marketing")]));
  const k = await contact(c);
  await consent(c, k, "marketing");
  const { linkToken } = await import("@/lib/automation/links");
  const token = linkToken("u", { c, k });
  vi.stubEnv("LINK_TOKEN_SECRET", "");
  try {
    await tick();
    expect(gmail.sent).toEqual([]);
    const run = await runOf(workflowId);
    expect(ok(await admin.from("enrollment_events").select("reason_code").eq("enrollment_id", run.id).eq("kind", "step_failed"), "read the history")).toEqual([{ reason_code: "LINK_SECRET_MISSING" }]);
    const answer = await unsubscribeGet(new Request(`${APP}/u/${token}`), routeArgs(token));
    expect([answer.status, await answer.text()]).toEqual([404, "This link is no longer active."]);
  } finally {
    vi.stubEnv("LINK_TOKEN_SECRET", LINK_SECRET);
  }
});

test("an email activity shows the message's subject and status on the timeline", async () => {
  const c = await gmailClient("Timeline");
  await publishWorkflow(fx, { id: c }, flow([mail("n_mail0001", "Your visit on Tuesday", "See you soon.")]));
  const k = await contact(c);
  await tick();
  // read as the member, with their own row-level security (EF20)
  const activities = ok(await owner.client.from("activities").select("id, type, body, created_at, opportunity_id").eq("contact_id", k), "read the timeline");
  expect(activities).toHaveLength(1);
  const messages = await timelineMessages(owner.client, c, activities);
  const html = renderToStaticMarkup(Timeline({ activities, timeZone: "America/New_York", messages }));
  expect(html).toContain("Your visit on Tuesday");
  expect(html).toContain("Sent");
  // a message removed by retention
  ok(await admin.from("messages").delete().eq("client_id", c).select("id"), "remove the message");
  const gone = renderToStaticMarkup(Timeline({ activities, timeZone: "America/New_York", messages: await timelineMessages(owner.client, c, activities) }));
  expect(gone).toContain("Message older than 13 months");
});
