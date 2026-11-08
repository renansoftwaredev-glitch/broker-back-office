import { beforeEach, expect, test, vi } from "vitest";
import { FakeSupabase } from "../actions/fake-supabase";

// Task F1-2d (funding spec §12, bar d): the portal's POST /d/[token]/sign refuses before it writes anything. The service-role client is a
// fake that records every query: a refusal makes no write, no request, no document and no token.
const admin = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => admin.client }));

import { POST } from "@/app/(public)/d/[token]/sign/route";

const APP = "http://localhost:3100";
const TOKEN = "Portal_sign_fixture_token".padEnd(43, "0");
const fake = new FakeSupabase();
const LIVE = { link_id: 3, client_id: 7, contact_id: 11, opportunity_id: 13, business: "Trifecta Funding", timezone: "America/New_York" };
const BOXES = [
  { id: 21, kind: "authorization", status: "needed", authorization_kind: "data_sharing", scope: { lender_classes: ["Term loan lenders"] } },
  { id: 22, kind: "authorization", status: "needed", authorization_kind: "credit_pull", scope: { pull_type: "soft" } },
  { id: 23, kind: "application", status: "needed", authorization_kind: null, scope: {} },
];
const GOOD = { requestIds: [21, 22], eRecords: true, name: "Dee Test" };

beforeEach(() => {
  fake.reset();
  admin.client = fake.client();
  vi.stubEnv("APP_URL", APP);
  fake.ok("rpc.document_link_resolve", [LIVE]);
  fake.ok("document_requests.select", BOXES);
  fake.ok("opportunities.select", { contact_id: 11, custom: { amount_requested: 6_000_000 } });
  fake.ok("contacts.select", { id: 11, first_name: "Dee", last_name: "Test", email: "dee@example.test", phone: null, custom: {}, company_id: null });
  fake.ok("vault_values.select", []);
});

function post(body: unknown, headers: Record<string, string> = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return POST(
    new Request(`${APP}/d/${TOKEN}/sign`, {
      method: "POST",
      body: text,
      headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(text)), origin: "null", ...headers },
    }),
    { params: Promise.resolve({ token: TOKEN }) },
  );
}
const WRITES = /\.(insert|update|upsert|delete)$|^rpc\.(link_application_document_begin|signing_issue_token|link_authorize|signing_consent|signing_complete)$/;
const writes = () => fake.calls.filter((c) => WRITES.test(c.key) || (c.key === "rpc.link_application_sign" && (c.payload as { p_document_id: unknown }).p_document_id !== null));

test("a body over the cap, or with no length, is Not found before the token is looked up", async () => {
  const big = await post({ ...GOOD, name: "x".repeat(5000) });
  expect(big.status).toBe(404);
  const chunked = await POST(new Request(`${APP}/d/${TOKEN}/sign`, { method: "POST", body: "{}", headers: { origin: "null" } }), { params: Promise.resolve({ token: TOKEN }) });
  expect(chunked.status).toBe(404);
  expect(fake.calls).toEqual([]);
});

test("another site's Origin is refused before anything; the page's own (null under no-referrer) and the app's are taken", async () => {
  expect((await post(GOOD, { origin: "https://evil.example" })).status).toBe(404);
  expect(fake.calls).toEqual([]);
  for (const origin of ["null", APP]) {
    fake.calls = [];
    fake.ok("rpc.link_application_sign", null);
    fake.failOnce("rpc.link_application_sign", { code: "22023", message: "already signed" });
    expect((await post(GOOD, { origin })).status).toBe(409);
  }
});

test("a dead link is Not found", async () => {
  fake.ok("rpc.document_link_resolve", []);
  expect((await post(GOOD)).status).toBe(404);
  expect(writes()).toEqual([]);
});

test("the e-records box, the typed name and every box are required; each refusal is plain words and writes nothing", async () => {
  const cases: [unknown, string][] = [
    ["not json", "invalid"],
    [{ ...GOOD, eRecords: false }, "E_RECORDS"],
    [{ requestIds: [21, 22], name: "Dee Test" }, "E_RECORDS"],
    [{ ...GOOD, name: "" }, "NAME"],
    [{ ...GOOD, name: "   " }, "NAME"],
    [{ ...GOOD, name: "x".repeat(201) }, "NAME"],
    [{ ...GOOD, name: "Dee\u0007Test" }, "NAME"],
    [{ ...GOOD, requestIds: [21] }, "BOXES"], // the soft credit check left unticked
    [{ ...GOOD, requestIds: [21, 22, 99] }, "BOXES"], // a box that is not this link's
    [{ ...GOOD, requestIds: [21, 22, 23] }, "BOXES"], // the application is not a box
  ];
  for (const [body, code] of cases) {
    fake.calls = [];
    const response = await post(body);
    const answer = (await response.json()) as { error: string; message: string };
    expect([response.status, answer.error], JSON.stringify(body)).toEqual([400, code]);
    expect(answer.message.length).toBeGreaterThan(10);
    expect(writes()).toEqual([]);
  }
});

test("a fee box set by staff must be ticked too; a box the page cannot say in full refuses", async () => {
  fake.ok("document_requests.select", [...BOXES, { id: 24, kind: "authorization", status: "needed", authorization_kind: "fee_terms", scope: { fee_bp: 300, fee_basis: "funded_amount" } }]);
  expect(((await (await post(GOOD)).json()) as { error: string }).error).toBe("BOXES");
  fake.ok("document_requests.select", [{ ...BOXES[0]!, scope: { unknown_key: true } }, BOXES[1]!, BOXES[2]!]);
  expect(((await (await post(GOOD)).json()) as { error: string }).error).toBe("BOXES");
  expect(writes()).toEqual([]);
});

test("the definer's refusals answer in plain words, with no document, token or permission", async () => {
  for (const [message, code] of [["already signed", "SIGNED"], ["no application to sign", "CLOSED"], ["no open file", "CLOSED"], ["not a funding file", "CLOSED"]] as const) {
    fake.calls = [];
    fake.failOnce("rpc.link_application_sign", { code: "22023", message });
    const response = await post(GOOD);
    expect([response.status, ((await response.json()) as { error: string }).error]).toEqual([409, code]);
    expect(fake.one("rpc.link_application_sign").payload).toMatchObject({ p_document_id: null }); // hash first
    expect(writes()).toEqual([]);
  }
  fake.failOnce("rpc.link_application_sign", { code: "22023", message: "link not found" });
  expect((await post(GOOD)).status).toBe(404);
});
