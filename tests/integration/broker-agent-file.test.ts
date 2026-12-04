// Broker P1 Task 6 (spec 6.2 step 5, 6.5): the agent's file page reads only the agent's own file, against the local Supabase. Agent B's
// session reads nothing of agent A's file (the page answers 404 for null), and agent A's view carries the offer's terms with no lender name.
// The agent's list of files links each row to its page.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { Fixture, localAdmin, type Member, ok } from "./db";

vi.mock("server-only", () => ({}));
import { agentFileView } from "@/lib/partners/files";
import { readAgentFile } from "@/lib/partners/files-server";
import { newLinkToken } from "@/lib/proposals/token";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
let fx: Fixture;
let owner: Member;
let clientId = 0;
let code = "";
let referralId = 0;
const a = newLinkToken();
const b = newLinkToken();

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `File Funding ${stamp}`, pack_key: "funding" }).select("id").single(), "make a client").id;
  owner = await fx.owner();
  ok(await owner.client.rpc("partner_program_save", { p_client_id: clientId, p_name: "File Funding", p_kind: "funding" }), "start the program");
  code = ok(await admin.from("partner_programs").select("code").eq("client_id", clientId).single(), "read the code").code;
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "business_funding", name: "Business funding" }).select("id").single(), "a pipeline").id;
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline, key: "new_application", name: "New Application", position: 0, kind: "open" }).select("id").single(), "a stage").id;
  const users: number[] = [];
  for (const [name, token] of [["Lakeshore", a], ["Meridian", b]] as const) {
    const made = ok(await owner.client.rpc("partner_add", { p_client_id: clientId, p_name: name, p_kind: "iso", p_person_name: `${name} Agent`, p_email: `${name.toLowerCase()}-${stamp}@example.test`, p_earns_commission: true }), "add") as { partner_id: number; user_id: number };
    ok(await admin.from("partner_sessions").insert({ id_hash: token.hash, client_id: clientId, partner_user_id: made.user_id, expires_at: new Date(Date.now() + 86_400_000).toISOString() }).select("client_id"), "sign in");
    users.push(made.user_id);
  }
  const contact = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Dana", last_name: "Copperline", email: `dana-${stamp}@example.test` }).select("id").single(), "a contact").id;
  const deal = ok(await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline, stage_id: stage, contact_id: contact, name: "Copperline Bakery" }).select("id").single(), "a deal").id;
  const lakeshore = ok(await admin.from("partner_users").select("partner_id").eq("id", users[0]!).single(), "read").partner_id;
  referralId = ok(await admin.from("referrals").insert({ client_id: clientId, partner_id: lakeshore, partner_user_id: users[0]!, source: "form", contact_id: contact, opportunity_id: deal,
    first_name: "Dana", last_name: "Copperline", business_name: "Copperline Bakery", purpose: "Equipment", outcome: "created", consent_version: "v2", consent_sha256: "a".repeat(64) }).select("id").single(), "a referral").id;
  const lender = ok(await admin.from("lenders").insert({ client_id: clientId, name: "ZZ-SECRET-LENDER", class: "term" }).select("id").single(), "a lender").id;
  const submission = ok(await admin.from("submissions").insert({ client_id: clientId, opportunity_id: deal, lender_id: lender, product: "Term loan", authorization_ids: [] }).select("id").single(), "a submission").id;
  ok(await admin.from("offers").insert({ client_id: clientId, submission_id: submission, opportunity_id: deal, amount_cents: 5_000_000, term_months: 12, payment_cents: 50_000,
    payment_frequency: "weekly", total_repayment_cents: 6_000_000, published_at: new Date().toISOString() }).select("id"), "a published offer");
});

afterAll(async () => {
  await fx?.cleanup();
});

test("agent B's session reads nothing of agent A's file; a missing file reads the same", async () => {
  expect(await readAgentFile(code, b.token, referralId)).toBeNull();
  expect(await readAgentFile(code, a.token, referralId + 100_000)).toBeNull();
});

test("agent A reads their file: where it stands and the offer's terms, never the lender", async () => {
  const raw = await readAgentFile(code, a.token, referralId);
  expect(raw).not.toBeNull();
  const view = agentFileView(raw!, "America/Chicago");
  expect(view.headline).toBe("In progress: New Application");
  expect(view.offers).toEqual([{ amount: "$50,000.00", term: "12 months", payment: "$500.00 weekly", total: "$60,000.00" }]);
  expect(view.commission).toEqual({ expected: "Set when the file funds", paid: "$0.00" });
  expect(JSON.stringify(raw)).not.toContain("ZZ-SECRET-LENDER");
});

test("the agent's list carries each file's id, for its link", async () => {
  const list = ok(await admin.rpc("partner_referrals_list", { p_code: code, p_session_hash: a.hash, p_search: "", p_limit: 25, p_offset: 0 }), "list") as { rows: { id: number }[] };
  expect(list.rows.map((r) => r.id)).toContain(referralId);
});
