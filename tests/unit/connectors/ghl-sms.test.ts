// Texting through the client's own GoHighLevel account (engine Task 70): how a GoHighLevel failure reads to the engine, the send and export
// calls as the official v3 pages give them (task-70-verify.md rows 1-13, 37; EN132), GoHighLevel's do-not-disturb as the pre-send read sees
// it (rows 14-15, EN133), and the card's words.
import { expect, test, vi } from "vitest";
import { classify } from "@/lib/automation/errors";
import { reasonText } from "@/lib/automation/describe";
import { throttleFor, toProviderError } from "@/lib/connectors/ghl-sms/sms";
import { GHL_INVALID_WORDS, ghlTextingCard, ghlTextingMissing } from "@/lib/connectors/ghl-sms/spec";
import { createGhlClient } from "@/lib/ghl/client";
import { dndOn, GhlAuthError, GhlRateLimitError, GhlRequestError } from "@/lib/ghl/types";

test.each([
  [new GhlAuthError(401), "GHL_HTTP_401", "auth"],
  [new GhlAuthError(403), "GHL_HTTP_403", "auth"],
  [new GhlRateLimitError(5_000), "GHL_HTTP_429", "rate_limit"],
  [new GhlRequestError(0, "", undefined, false), "GHL_TIMEOUT", "unknown"],
  [new GhlRequestError(0, "", undefined, true), "GHL_UNREACHABLE", "transient"],
  [new GhlRequestError(422, "bad"), "GHL_HTTP_422", "permanent"],
  [new GhlRequestError(400, "bad"), "GHL_HTTP_400", "permanent"],
  [new GhlRequestError(502, "bad"), "GHL_HTTP_502", "unknown"],
  [new GhlRequestError(200, "unexpected response: no messageId"), "GHL_ANSWER_INVALID", "unknown"],
  [new GhlRequestError(400, "Message from an Unregistered Number (30034)"), "GHL_A2P_UNREGISTERED", "auth"],
  [new GhlRequestError(400, "", "30034"), "GHL_A2P_UNREGISTERED", "auth"],
  // review M1: only a 4xx refusal is the hold; a 502 that happens to carry 30034 is still an unclear outcome
  [new GhlRequestError(502, "Message from an Unregistered Number (30034)"), "GHL_HTTP_502", "unknown"],
])("a GoHighLevel error %o maps to %s and its engine class %s", (error, code, kind) => {
  const mapped = toProviderError(error);
  expect(mapped.code).toBe(code);
  expect(classify(mapped, "at_most_once")).toBe(kind);
  expect(mapped.message).toBe(code); // only the code is kept: GHL's own words never travel on
});

test("a rate limit keeps GoHighLevel's wait", () => {
  expect(toProviderError(new GhlRateLimitError(5_000)).retryAfterMs).toBe(5_000);
});

test("the GoHighLevel codes have words, and GHL_DND blocks for good", async () => {
  const { PERMANENT_CODES } = await import("@/lib/automation/errors");
  expect(PERMANENT_CODES.has("GHL_DND")).toBe(true);
  expect(reasonText("GHL_DND")).toBe("they are on do-not-disturb in GoHighLevel");
  expect(reasonText("GHL_TEXTING_OFF")).toBe("GoHighLevel texting is off for this client");
  expect(reasonText("GHL_A2P_UNREGISTERED")).toMatch(/approved texting campaign.*A2P Verified/);
});

test("do-not-disturb on the whole contact, or on texts as active or permanent, blocks texts; inactive does not", () => {
  expect(dndOn({ dnd: true }, "SMS")).toBe(true);
  expect(dndOn({ dndSettings: { SMS: { status: "active" } } }, "SMS")).toBe(true);
  expect(dndOn({ dndSettings: { SMS: { status: "permanent" } } }, "SMS")).toBe(true); // verify row 15
  expect(dndOn({ dndSettings: { SMS: { status: "inactive" }, Email: { status: "active" } } }, "SMS")).toBe(false);
  expect(dndOn({}, "SMS")).toBe(false);
});

type Call = { url: URL; method: string; body: unknown };
function ghlWith(answers: Response[]) {
  const calls: Call[] = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: new URL(String(input)), method: init?.method ?? "GET", body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
    return answers.shift() ?? new Response("{}", { status: 200 });
  });
  const client = createGhlClient({ token: "pit-token", locationId: "loc1", baseUrl: "https://ghl.test", fetchFn: fetchFn as unknown as typeof fetch, sleep: async () => {} });
  return { client, calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("sendSms posts the v3 body the official page requires and returns GoHighLevel's message id", async () => {
  const { client, calls } = ghlWith([json({ conversationId: "conv1", messageId: "msg1" })]);
  expect(await client.sendSms({ contactId: "gc1", message: "Your visit is set.", toNumber: "+12125550166" })).toEqual({ messageId: "msg1" });
  expect(calls).toEqual([
    {
      url: new URL("https://ghl.test/conversations/messages"),
      method: "POST",
      body: { type: "SMS", contactId: "gc1", message: "Your visit is set.", status: "pending", toNumber: "+12125550166" },
    },
  ]);
});

test("sendSms is tried once: a 5xx or a lost answer is never sent again", async () => {
  const failing = ghlWith([json({ message: "boom" }, 500), json({ messageId: "late" })]);
  await expect(failing.client.sendSms({ contactId: "gc1", message: "x" })).rejects.toMatchObject({ status: 500 });
  expect(failing.calls).toHaveLength(1);
  const empty = ghlWith([json({ conversationId: "conv1" })]);
  await expect(empty.client.sendSms({ contactId: "gc1", message: "x" })).rejects.toMatchObject({ status: 200 });
});

test("exportMessages reads the location's texts oldest first from a start date, one bounded page with GoHighLevel's next cursor", async () => {
  const { client, calls } = ghlWith([json({ messages: [{ id: "m1", direction: "inbound", body: "hi", from: "+12125550166", dateAdded: "2026-10-13T10:00:00.000Z" }], nextCursor: "n2", total: 2 })]);
  const page = await client.exportMessages({ startDate: "2026-10-13T09:58:00.000Z", limit: 5_000 });
  expect(page).toEqual({ messages: [expect.objectContaining({ id: "m1" })], nextCursor: "n2" });
  const query = Object.fromEntries(calls[0]!.url.searchParams);
  expect(calls[0]!.url.pathname).toBe("/conversations/messages/export");
  expect(query).toEqual({ locationId: "loc1", channel: "SMS", sortBy: "createdAt", sortOrder: "asc", limit: "1000", startDate: "2026-10-13T09:58:00.000Z" });
  await client.exportMessages({ startDate: "2026-10-13T09:58:00.000Z", limit: 1, cursor: "n2" });
  expect(Object.fromEntries(calls[1]!.url.searchParams)).toMatchObject({ limit: "10", cursor: "n2" });
});

test("two senders on one GoHighLevel location share one throttle window; another location has its own (review M2)", () => {
  expect(throttleFor("loc-shared")).toBe(throttleFor("loc-shared"));
  expect(throttleFor("loc-other")).not.toBe(throttleFor("loc-shared"));
});

test("the GoHighLevel texting card says what it does, who bills it, and one sentence on what is still missing", () => {
  expect(ghlTextingCard).toMatchObject({
    key: "ghl",
    label: "GoHighLevel texting",
    does: "Send texts through this client's GoHighLevel account, once its own texting registration is approved there.",
    billedBy: "Texts are billed by GoHighLevel to your GoHighLevel account.",
  });
  expect(ghlTextingCard.outsideWait).toBe("Needs the GoHighLevel connection with the Conversations permission, and this account's own approved texting campaign");
  expect(ghlTextingMissing({ ghl: "none", texting: null, a2p: false })).toBe("Connect GoHighLevel first, in Settings → GoHighLevel.");
  expect(ghlTextingMissing({ ghl: "connected", texting: null, a2p: false })).toBe("Add the Conversations permissions (send and read) to the GoHighLevel key, then turn texting on.");
  expect(ghlTextingMissing({ ghl: "connected", texting: { status: "connected", code: null }, a2p: false })).toBe(
    "Confirm below that this client's own GoHighLevel account shows an approved texting campaign.",
  );
  expect(ghlTextingMissing({ ghl: "connected", texting: { status: "invalid", code: "GHL_HTTP_401" }, a2p: true })).toBe(GHL_INVALID_WORDS.GHL_HTTP_401);
  expect(ghlTextingMissing({ ghl: "connected", texting: { status: "connected", code: null }, a2p: true })).toBeNull();
  // review M4: the reply poll failed while sending still works
  expect(ghlTextingMissing({ ghl: "connected", texting: { status: "connected", code: "GHL_ANSWER_INVALID" }, a2p: true })).toBe(
    "GoHighLevel did not return this client's replies; texts still go out.",
  );
  // fix round 2: the replies sentence never hides the campaign step; both show, the campaign first
  expect(ghlTextingMissing({ ghl: "connected", texting: { status: "connected", code: "GHL_ANSWER_INVALID" }, a2p: false })).toBe(
    "Confirm below that this client's own GoHighLevel account shows an approved texting campaign. GoHighLevel did not return this client's replies; texts still go out.",
  );
  expect(Object.values(GHL_INVALID_WORDS).join(" ")).not.toMatch(/[A-Z]{3,}_/); // words, never codes
});
