import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
// redirect() ends a server action by throwing; the test sees where it was sent
const navigation = vi.hoisted(() => ({ to: null as string | null }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    navigation.to = url;
    throw new Error("NEXT_REDIRECT");
  },
}));

import {
  createWebhookEndpoint, deleteClosedDay, deleteWebhookEndpoint, rotateWebhookSecret, saveClosedDay, saveContactTimezone, saveMessageLinks, saveSendingRules,
  saveWebhookMapping, setClientPause, startGoogleConnect, updateWebhookEndpoint,
} from "@/lib/actions/connections";
import { ADMIN_ONLY, CODE_MESSAGES } from "@/lib/actions/common";
import { fake } from "./fake-supabase";

// The Connections and Closed days settings (engine Task 15). The fake answers every role check with an owner unless a test says
// otherwise; `writes()` is every call that could change something.
const SECRET = "whsec_c2VjcmV0c2VjcmV0c2VjcmV0c2VjcmV0c2VjcmV0MTIzNA==";
const writes = () => fake.calls.filter((c) => /\.(insert|update|upsert|delete)$/.test(c.key) || c.key.startsWith("rpc."));
const asStaff = () => fake.ok("agency_members.select", { role: "staff" });

const rules = {
  client_id: 7,
  quiet_start: "09:30",
  quiet_end: "19:00",
  sunday_start: "13:00",
  marketing_sms_per_day: 2,
  sms_per_day: 4,
  hold_all: false,
  held_workflow_ids: [11],
};

beforeEach(() => {
  fake.reset();
  vi.stubEnv("APP_URL", "http://localhost:3100");
  fake.ok("clients.select", { agency_id: 1 });
  fake.ok("agency_members.select", { role: "owner" });
});

test("an endpoint is created through the RPC and the secret is returned once", async () => {
  fake.ok("rpc.webhook_endpoint_create", [{ id: 31, public_id: "AbCdEfGhIjKlMnOpQrStUvWx", secret: SECRET }]);
  expect(await createWebhookEndpoint({ client_id: 7, direction: "in", name: " Site form ", preset: "generic", lead_source: false })).toEqual({
    ok: true,
    data: { id: 31, address: "http://localhost:3100/api/hooks/in/AbCdEfGhIjKlMnOpQrStUvWx", secret: SECRET },
  });
  expect(fake.one("rpc.webhook_endpoint_create").payload).toEqual({
    p_client_id: 7, p_direction: "in", p_name: "Site form", p_preset: "generic", p_lead_source: false, p_field_list: [], p_auth_mode: "standard",
  });

  // a tool's preset (Tasks 45, 47) is made with its own sender check: the key in a header, or in Google's payload
  for (const [preset, check] of [
    ["zapier", { p_auth_mode: "header_key", p_header_name: "x-trifecta-key" }],
    ["google_ads", { p_auth_mode: "payload_key", p_payload_key_path: "google_key" }],
  ] as const) {
    fake.reset();
    fake.ok("clients.select", { agency_id: 1 });
    fake.ok("agency_members.select", { role: "admin" });
    fake.ok("rpc.webhook_endpoint_create", [{ id: 33, public_id: "AbCdEfGhIjKlMnOpQrStUvWx", secret: SECRET }]);
    expect((await createWebhookEndpoint({ client_id: 7, direction: "in", name: "Leads", preset })).ok).toBe(true);
    expect(fake.one("rpc.webhook_endpoint_create").payload).toEqual({
      p_client_id: 7, p_direction: "in", p_name: "Leads", p_preset: preset, p_lead_source: true, p_field_list: [], ...check,
    });
  }

  // an outbound one: an https address and the values it may carry, no address of ours
  fake.reset();
  fake.ok("clients.select", { agency_id: 1 });
  fake.ok("agency_members.select", { role: "admin" });
  fake.ok("rpc.webhook_endpoint_create", [{ id: 32, public_id: null, secret: SECRET }]);
  const out = { client_id: 7, direction: "out" as const, name: "Zapier", url: "https://hooks.zapier.com/hooks/catch/1/abc/", field_list: ["contact.email", "contact.first_name"] };
  expect(await createWebhookEndpoint(out)).toEqual({ ok: true, data: { id: 32, address: null, secret: SECRET } });
  expect(fake.one("rpc.webhook_endpoint_create").payload).toEqual({
    p_client_id: 7, p_direction: "out", p_name: "Zapier", p_url: out.url, p_lead_source: true, p_field_list: out.field_list,
  });
});

test("an endpoint is refused before any write: staff, no APP_URL, a plain-http or odd-port address, a value not on the list", async () => {
  asStaff();
  expect(await createWebhookEndpoint({ client_id: 7, direction: "in", name: "Site form" })).toEqual({ ok: false, error: ADMIN_ONLY });
  fake.ok("agency_members.select", { role: "owner" });
  vi.stubEnv("APP_URL", "");
  expect(await createWebhookEndpoint({ client_id: 7, direction: "in", name: "Site form" })).toEqual({
    ok: false,
    error: "This app's web address is not set up yet, so a webhook address cannot be made. Ask whoever runs the app.",
  });
  for (const url of ["http://hooks.example.com/x", "https://hooks.example.com:8443/x", "not a url", `https://h.example.com/${"a".repeat(2050)}`]) {
    expect(await createWebhookEndpoint({ client_id: 7, direction: "out", name: "Zap", url }), url).toMatchObject({ ok: false, fieldErrors: { url: expect.any(String) } });
  }
  // a host ending in a dot is the same host, written so that what staff see of it would be cut wrong (EN60)
  for (const url of ["https://tok3n.m.pipedream.net./hook", "https://hooks.example.com."]) {
    expect(await createWebhookEndpoint({ client_id: 7, direction: "out", name: "Zap", url }), url).toEqual({
      ok: false,
      error: "Check the highlighted fields.",
      fieldErrors: { url: "Remove the dot at the end of the address." },
    });
  }
  fake.ok("webhook_endpoints.select", { client_id: 7, direction: "out" });
  expect(await updateWebhookEndpoint({ id: 32, url: "https://tok3n.m.pipedream.net./hook" })).toMatchObject({ fieldErrors: { url: "Remove the dot at the end of the address." } });
  expect(await createWebhookEndpoint({ client_id: 7, direction: "out", name: "Zap", url: "https://h.example.com/x", field_list: ["contact.ssn"] })).toMatchObject({
    ok: false,
    fieldErrors: { "field_list.0": "Choose values from the list" },
  });
  expect(await createWebhookEndpoint({ client_id: 7, direction: "in", name: "Form", preset: "made_up" })).toMatchObject({ ok: false, fieldErrors: { preset: expect.any(String) } });
  expect(writes()).toEqual([]);
});

test("rotating, editing and deleting an endpoint check the caller's role on the endpoint's own client first", async () => {
  fake.ok("webhook_endpoints.select", { client_id: 7, direction: "out" });
  fake.ok("rpc.webhook_endpoint_rotate", SECRET);
  fake.ok("webhook_endpoints.update", [{ id: 32 }]);
  fake.ok("webhook_endpoints.delete", [{ id: 32 }]);
  expect(await rotateWebhookSecret({ id: 32 })).toEqual({ ok: true, data: { secret: SECRET } });
  expect(await updateWebhookEndpoint({ id: 32, enabled: false })).toEqual({ ok: true, data: { id: 32 } });
  expect(fake.one("webhook_endpoints.update").payload).toEqual({ enabled: false });
  expect(await deleteWebhookEndpoint({ id: 32 })).toEqual({ ok: true, data: { id: 32 } });
  expect(fake.all("clients.select").map((c) => c.filters)).toEqual([0, 1, 2].map(() => [["eq", "id", 7], ["maybeSingle"]]));

  fake.reset();
  fake.ok("webhook_endpoints.select", { client_id: 7, direction: "in" });
  fake.ok("clients.select", { agency_id: 1 });
  asStaff();
  for (const run of [() => rotateWebhookSecret({ id: 31 }), () => updateWebhookEndpoint({ id: 31, enabled: false }), () => deleteWebhookEndpoint({ id: 31 })]) {
    expect(await run()).toEqual({ ok: false, error: ADMIN_ONLY });
  }
  fake.ok("agency_members.select", { role: "owner" });
  expect(await updateWebhookEndpoint({ id: 31, url: "https://h.example.com/x" })).toEqual({ ok: false, error: "An inbound webhook has no address to set." });
  fake.ok("webhook_endpoints.select", null);
  expect(await deleteWebhookEndpoint({ id: 99 })).toEqual({ ok: false, error: "Webhook not found." });
  expect(writes()).toEqual([]);
});

test("a mapping is saved only when mappingSchema reads it; marketing consent needs an evidence path (EN52)", async () => {
  fake.ok("webhook_endpoints.select", { client_id: 7, direction: "in" });
  fake.ok("webhook_endpoints.update", [{ id: 31 }]);
  const mapping = { fields: { email: "contact.email", phone: "contact.phone" }, consent: { sms: "marketing", evidence_path: "agree" } };
  expect(await saveWebhookMapping({ id: 31, name: "Site form", mapping, id_path: "lead.id", auth_mode: "standard", lead_source: true })).toEqual({ ok: true, data: { id: 31 } });
  expect(fake.one("webhook_endpoints.update").payload).toEqual({
    name: "Site form", mapping, id_path: "lead.id", auth_mode: "standard", header_name: null, payload_key_path: null, lead_source: true,
  });

  // what is left out stays as it is; a new sender check clears the other check's field
  fake.calls = [];
  expect(await saveWebhookMapping({ id: 31, mapping })).toEqual({ ok: true, data: { id: 31 } });
  expect(fake.one("webhook_endpoints.update").payload).toEqual({ mapping });
  fake.calls = [];
  expect(await saveWebhookMapping({ id: 31, mapping, auth_mode: "payload_key", payload_key_path: "secret", header_name: "X-Key" })).toEqual({ ok: true, data: { id: 31 } });
  expect(fake.one("webhook_endpoints.update").payload).toEqual({ mapping, auth_mode: "payload_key", payload_key_path: "secret", header_name: null });
  fake.calls = [];
  expect(await saveWebhookMapping({ id: 31, mapping, auth_mode: "header_key", header_name: "X-Key", id_path: "" })).toEqual({ ok: true, data: { id: 31 } });
  expect(fake.one("webhook_endpoints.update").payload).toEqual({ mapping, auth_mode: "header_key", header_name: "X-Key", payload_key_path: null, id_path: null });

  fake.calls = [];
  const noProof = { fields: { email: "email" }, consent: { sms: "marketing" } };
  expect(await saveWebhookMapping({ id: 31, mapping: noProof })).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { "mapping.consent.evidence_path": "Marketing consent needs the field that shows they agreed" },
  });
  expect(await saveWebhookMapping({ id: 31, mapping: { fields: { nickname: "n" } } })).toMatchObject({ ok: false });
  expect(await saveWebhookMapping({ id: 31, mapping: { fields: { source: "utm.source" } } })).toMatchObject({
    ok: false,
    fieldErrors: { "mapping.fields": "Map at least a first name, last name, email or phone" },
  });
  expect(await saveWebhookMapping({ id: 31, mapping, auth_mode: "header_key" })).toMatchObject({ ok: false, fieldErrors: { header_name: "Enter the header the key comes in" } });
  expect(await saveWebhookMapping({ id: 31, mapping, auth_mode: "payload_key" })).toMatchObject({ ok: false, fieldErrors: { payload_key_path: "Enter where the key is in the payload" } });
  expect(writes()).toEqual([]);

  fake.ok("webhook_endpoints.select", { client_id: 7, direction: "out" });
  expect(await saveWebhookMapping({ id: 32, mapping })).toEqual({ ok: false, error: "Only an inbound webhook has a field mapping." });
  expect(writes()).toEqual([]);
});

test("a wider quiet window is refused before any write", async () => {
  for (const [field, value] of [["quiet_start", "08:59"], ["quiet_end", "20:30"], ["sunday_start", "11:00"]] as const) {
    expect(await saveSendingRules({ ...rules, [field]: value }), field).toEqual({
      ok: false,
      error: "Check the highlighted fields.",
      fieldErrors: { [field]: "You can make the window shorter, not longer." },
    });
  }
  expect(await saveSendingRules({ ...rules, quiet_end: "09:00" })).toMatchObject({ fieldErrors: { quiet_end: "End the window after it starts" } });
  expect(await saveSendingRules({ ...rules, sunday_start: "19:00" })).toMatchObject({ fieldErrors: { sunday_start: "Start Sundays before the window ends" } });
  expect(await saveSendingRules({ ...rules, sms_per_day: 6 })).toMatchObject({ fieldErrors: { sms_per_day: "You can lower this limit, not raise it." } });
  expect(await saveSendingRules({ ...rules, marketing_sms_per_day: 4 })).toMatchObject({ fieldErrors: { marketing_sms_per_day: "You can lower this limit, not raise it." } });
  // an emptied box is sent as NaN (sending-rules-form.tsx): it is a missing number, never 0
  expect(await saveSendingRules({ ...rules, sms_per_day: Number.NaN, marketing_sms_per_day: 2.5 })).toMatchObject({
    fieldErrors: { sms_per_day: "Enter a whole number", marketing_sms_per_day: "Enter a whole number" },
  });
  expect(writes()).toEqual([]);
  expect(fake.all("agency_members.select")).toEqual([]); // refused before the role check
});

// Task 33: the monthly AI spending cap, in cents, saved with the other rules; left out keeps it
test("the AI spending cap is a whole number of cents from $0 to $10,000, saved with the rules", async () => {
  for (const value of [-1, 1.5, Number.NaN, 1_000_001])
    expect(await saveSendingRules({ ...rules, ai_monthly_cap_cents: value }), String(value)).toMatchObject({ ok: false, fieldErrors: { ai_monthly_cap_cents: expect.any(String) } });
  expect(writes()).toEqual([]);
  fake.ok("workflows.select", [{ id: 11 }]);
  fake.ok("messaging_settings.update", [{ client_id: 7 }]);
  expect(await saveSendingRules({ ...rules, ai_monthly_cap_cents: 5_000 })).toEqual({ ok: true, data: { client_id: 7 } });
  expect(fake.one("messaging_settings.update").payload).toMatchObject({ ai_monthly_cap_cents: 5_000 });
});

test("sending rules update the row, or make it the first time, with the holds; a workflow of another client is refused", async () => {
  fake.ok("workflows.select", [{ id: 11 }]);
  fake.ok("messaging_settings.update", [{ client_id: 7 }]);
  expect(await saveSendingRules(rules)).toEqual({ ok: true, data: { client_id: 7 } });
  const values = { quiet_start: "09:30", quiet_end: "19:00", sunday_start: "13:00", marketing_sms_per_day: 2, sms_per_day: 4, holds: { all: false, workflows: [11] } };
  expect(fake.one("messaging_settings.update").payload).toEqual(values);
  expect(fake.all("messaging_settings.insert")).toEqual([]);

  fake.calls = [];
  fake.ok("messaging_settings.update", []);
  fake.ok("messaging_settings.insert", [{ client_id: 7 }]);
  expect(await saveSendingRules({ ...rules, hold_all: true })).toEqual({ ok: true, data: { client_id: 7 } });
  expect(fake.one("messaging_settings.insert").payload).toEqual({ client_id: 7, ...values, holds: { all: true, workflows: [11] } });

  fake.calls = [];
  fake.ok("workflows.select", []);
  expect(await saveSendingRules(rules)).toMatchObject({ ok: false, fieldErrors: { held_workflow_ids: "Choose workflows of this client" } });
  asStaff();
  expect(await saveSendingRules(rules)).toEqual({ ok: false, error: ADMIN_ONLY });
  expect(writes()).toEqual([]);
});

test("a hold on a workflow in Deleted survives a save of the sending rules, whatever the form sends (final review C-I1)", async () => {
  // stored: 11 and 13 live, 12 in Deleted (restorable for 90 days), 14 gone for good (purged)
  fake.ok("messaging_settings.select", { holds: { all: false, workflows: [11, 12, 13, 14] } });
  fake.ok("workflows.select", [{ id: 11, deleted_at: null }, { id: 12, deleted_at: "2026-10-01T00:00:00Z" }, { id: 13, deleted_at: null }]);
  fake.ok("messaging_settings.update", [{ client_id: 7 }]);
  // the form shows only the live workflows: 11 ticked, 13 unticked, 12 never shown
  expect(await saveSendingRules(rules)).toEqual({ ok: true, data: { client_id: 7 } });
  expect(fake.one("messaging_settings.update").payload).toMatchObject({ holds: { all: false, workflows: [11, 12] } });
  expect(fake.one("messaging_settings.select").filters).toContainEqual(["eq", "client_id", 7]);
  // one read of this client's workflows covers the ticked ids and the stored ones
  expect(fake.one("workflows.select").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["in", "id", [11, 12, 13, 14]]]));

  // no live workflow left, so the form draws no boxes at all: the hold on 12 still stays
  fake.calls = [];
  expect(await saveSendingRules({ ...rules, held_workflow_ids: [] })).toEqual({ ok: true, data: { client_id: 7 } });
  expect(fake.one("messaging_settings.update").payload).toMatchObject({ holds: { workflows: [12] } });

  // the first save of a client (no settings row yet) keeps nothing it does not have
  fake.calls = [];
  fake.ok("messaging_settings.select", null);
  fake.ok("workflows.select", [{ id: 11, deleted_at: null }]);
  expect(await saveSendingRules(rules)).toEqual({ ok: true, data: { client_id: 7 } });
  expect(fake.one("messaging_settings.update").payload).toMatchObject({ holds: { workflows: [11] } });

  // a stored hold that cannot be read writes nothing (a save must never drop a hold it could not see)
  fake.calls = [];
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("messaging_settings.select", { code: "XX000", message: "raw database text" });
  expect(await saveSendingRules(rules)).toEqual({ ok: false, error: "Could not save the sending rules. Please try again." });
  expect(writes()).toEqual([]);
  logged.mockRestore();
});

test("pausing needs a reason; resuming clears it", async () => {
  fake.ok("messaging_settings.update", [{ client_id: 7 }]);
  expect(await setClientPause({ client_id: 7, paused: true, reason: "  " })).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { reason: "Enter why the workflows are paused" },
  });
  expect(await setClientPause({ client_id: 7, paused: true, reason: "x".repeat(201) })).toMatchObject({ fieldErrors: { reason: "Use 200 characters or fewer" } });
  expect(writes()).toEqual([]);

  expect(await setClientPause({ client_id: 7, paused: true, reason: " Owner on holiday " })).toEqual({ ok: true, data: { client_id: 7 } });
  expect(fake.one("messaging_settings.update").payload).toEqual({ paused_reason: "Owner on holiday" });
  fake.calls = [];
  expect(await setClientPause({ client_id: 7, paused: false, reason: "ignored" })).toEqual({ ok: true, data: { client_id: 7 } });
  expect(fake.one("messaging_settings.update").payload).toEqual({ paused_reason: null });

  fake.calls = [];
  asStaff();
  expect(await setClientPause({ client_id: 7, paused: false })).toEqual({ ok: false, error: ADMIN_ONLY });
  expect(writes()).toEqual([]);
});

test("booking and review links are https links with no spaces, at most 2,048 characters; blank clears one", async () => {
  fake.ok("clients.update", [{ id: 7 }]);
  expect(await saveMessageLinks({ client_id: 7, booking_url: " https://cal.example.com/acme ", review_url: "" })).toEqual({ ok: true, data: { id: 7 } });
  expect(fake.one("clients.update").payload).toEqual({ booking_url: "https://cal.example.com/acme", review_url: null });
  fake.calls = [];
  for (const bad of ["http://cal.example.com", "https://cal.example.com/a b", "cal.example.com", `https://${"a".repeat(2041)}`]) {
    expect(await saveMessageLinks({ client_id: 7, booking_url: bad, review_url: "" }), bad).toMatchObject({ ok: false, fieldErrors: { booking_url: expect.any(String) } });
  }
  expect(writes()).toEqual([]);
});

// Task 100 fix round 1 (I6): Yelp asks businesses never to ask for reviews (S34), so a Yelp address is refused as the review link, with a
// plain message; Yelp in the path of another address is fine
test("a Yelp address is refused as the review link", async () => {
  for (const yelp of ["https://www.yelp.com/biz/northside", "https://m.yelp.com/biz/northside", "https://yelp.ca/biz/x", "https://WWW.YELP.CO.UK/biz/x"]) {
    expect(await saveMessageLinks({ client_id: 7, booking_url: "", review_url: yelp }), yelp).toMatchObject({
      ok: false,
      fieldErrors: { review_url: "Yelp asks businesses not to request reviews, so a Yelp link cannot be the review link. Use your Google review link." },
    });
  }
  expect(writes()).toEqual([]);
  fake.ok("clients.update", [{ id: 7 }]);
  expect(await saveMessageLinks({ client_id: 7, booking_url: "", review_url: "https://g.page/r/northside/review?ref=yelp" })).toEqual({ ok: true, data: { id: 7 } });
});

test("a closed day ending before it starts is refused", async () => {
  fake.ok("client_closed_days.insert", [{ id: 5 }]);
  expect(await saveClosedDay({ client_id: 7, label: "Christmas", starts_on: "2026-12-25", ends_on: "2026-12-24", repeats_yearly: true })).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { ends_on: "End on or after the first day" },
  });
  expect(await saveClosedDay({ client_id: 7, label: "", starts_on: "2026-02-30", ends_on: "", repeats_yearly: false })).toMatchObject({
    fieldErrors: { label: "Enter a label", starts_on: "Use a date" },
  });
  expect(await saveClosedDay({ client_id: 7, label: "Long", starts_on: "2026-01-01", ends_on: "2027-01-02", repeats_yearly: true })).toMatchObject({
    fieldErrors: { ends_on: "A yearly closed time must be shorter than a year" },
  });
  expect(writes()).toEqual([]);

  // To left empty: one day
  expect(await saveClosedDay({ client_id: 7, label: "Christmas", starts_on: "2026-12-25", ends_on: "", repeats_yearly: true })).toEqual({ ok: true, data: { id: 5 } });
  expect(fake.one("client_closed_days.insert").payload).toEqual({ client_id: 7, label: "Christmas", starts_on: "2026-12-25", ends_on: "2026-12-25", repeats_yearly: true });

  fake.calls = [];
  fake.ok("client_closed_days.select", { client_id: 7 });
  fake.ok("client_closed_days.delete", [{ id: 5 }]);
  expect(await deleteClosedDay({ id: 5 })).toEqual({ ok: true, data: { id: 5 } });
  asStaff();
  expect(await saveClosedDay({ client_id: 7, label: "Christmas", starts_on: "2026-12-25", ends_on: "", repeats_yearly: true })).toEqual({ ok: false, error: ADMIN_ONLY });
  expect(await deleteClosedDay({ id: 5 })).toEqual({ ok: false, error: ADMIN_ONLY });
  expect(fake.all("client_closed_days.insert")).toEqual([]);
  expect(fake.all("client_closed_days.delete")).toHaveLength(1);
});

test("an invalid time zone for a contact is refused", async () => {
  for (const zone of ["UTC", "EST", "Etc/GMT+5", "Mars/Base", "america/chicago"]) {
    expect(await saveContactTimezone({ contact_id: 3, timezone: zone }), zone).toEqual({
      ok: false,
      error: "Check the highlighted fields.",
      fieldErrors: { timezone: "Choose a time zone from the list" },
    });
  }
  expect(writes()).toEqual([]);

  fake.ok("contacts.update", [{ id: 3 }]);
  expect(await saveContactTimezone({ contact_id: 3, timezone: "America/Chicago" })).toEqual({ ok: true, data: { id: 3 } });
  expect(fake.one("contacts.update").payload).toEqual({ timezone: "America/Chicago" });
  fake.calls = [];
  expect(await saveContactTimezone({ contact_id: 3, timezone: "" })).toEqual({ ok: true, data: { id: 3 } }); // Not set
  expect(fake.one("contacts.update").payload).toEqual({ timezone: null });
  expect(fake.all("agency_members.select")).toEqual([]); // any member who reaches the contact sets it

  fake.fail("contacts.update", { code: "23514", message: "unknown time zone" }); // a zone this database does not know
  expect(await saveContactTimezone({ contact_id: 3, timezone: "America/Chicago" })).toEqual({ ok: false, error: "Choose a time zone from the list." });
  fake.ok("contacts.update", []);
  expect(await saveContactTimezone({ contact_id: 3, timezone: "America/Chicago" })).toEqual({ ok: false, error: "Contact not found." });
});

// ---------------------------------------------------------------- Connect Google (engine Task 20)

const STATE = `${"A".repeat(20)}_-${"b".repeat(21)}`;
const connectGoogle = () => startGoogleConnect({ client_id: 7, scopes: ["gmail", "calendar"] });

describe("startGoogleConnect", () => {
  beforeEach(() => {
    navigation.to = null;
    vi.stubEnv("GOOGLE_CLIENT_ID", "unit-google-client");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "unit-google-secret");
    vi.stubEnv("GOOGLE_BASE_URL", "");
  });

  test("makes a state for the client and sends the owner to Google's own page", async () => {
    fake.ok("rpc.oauth_state_create", STATE);
    await expect(connectGoogle()).rejects.toThrow("NEXT_REDIRECT");
    expect(fake.one("rpc.oauth_state_create").payload).toEqual({ p_client_id: 7, p_provider: "google", p_scopes: ["gmail", "calendar"] });
    const url = new URL(navigation.to!);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("state")).toBe(`7.${STATE}`);
    expect(url.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/calendar.events openid email");
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:3100/api/oauth/google/callback");
    expect(url.searchParams.get("client_id")).toBe("unit-google-client");
  });

  test("fails closed in plain words when Google is not set up: no state, no redirect (EN88)", async () => {
    for (const [name, value] of [["GOOGLE_CLIENT_ID", ""], ["GOOGLE_CLIENT_SECRET", " "]] as const) {
      fake.calls = [];
      vi.stubEnv("GOOGLE_CLIENT_ID", "unit-google-client");
      vi.stubEnv("GOOGLE_CLIENT_SECRET", "unit-google-secret");
      vi.stubEnv(name, value);
      expect(await connectGoogle(), name).toEqual({ ok: false, error: "Google is not set up yet, so it cannot be connected. Ask whoever runs the app." });
      expect(writes(), name).toEqual([]);
      expect(navigation.to, name).toBeNull();
    }
  });

  test("with no APP_URL nothing is started (EF14)", async () => {
    vi.stubEnv("APP_URL", "");
    expect(await connectGoogle()).toEqual({ ok: false, error: "This app's web address is not set up yet, so Google cannot be connected. Ask whoever runs the app." });
    expect(writes()).toEqual([]);
    expect(navigation.to).toBeNull();
  });

  test("staff cannot connect Google, and a refusal by the database is said in words", async () => {
    asStaff();
    expect(await connectGoogle()).toEqual({ ok: false, error: ADMIN_ONLY });
    expect(writes()).toEqual([]);

    fake.ok("agency_members.select", { role: "owner" });
    fake.fail("rpc.oauth_state_create", { code: "EN004", message: "A demo client never connects to an outside account." });
    expect(await connectGoogle()).toEqual({ ok: false, error: CODE_MESSAGES.EN004 });
    expect(CODE_MESSAGES.EN004).toBe("A demo client never connects to an outside account.");
    fake.fail("rpc.oauth_state_create", { code: "CR007", message: "Only owners and admins can do this." });
    expect(await connectGoogle()).toEqual({ ok: false, error: ADMIN_ONLY });
    expect(navigation.to).toBeNull();
  });

  test("asks only for the scopes it knows, at least one", async () => {
    for (const scopes of [[], ["drive"]] as unknown as ("gmail" | "calendar" | "gbp")[][]) {
      expect(await startGoogleConnect({ client_id: 7, scopes })).toMatchObject({ ok: false, fieldErrors: expect.any(Object) });
    }
    expect(writes()).toEqual([]);
  });
});
