// Task F2-O (Rulings EN963, EN964): the words for each number of the connected Twilio account, the number a member's call goes from, the
// A2P status a shared service's campaign gives, the plain warning for a service that sends every text to one address, and the Phone
// numbers row of a number given to a team member. The Connections card points to Settings, Phone numbers for the account's numbers.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({}) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), unstable_rethrow() {}, redirect() {} }));

import { ConnectionsPanel } from "@/components/connections-panel";
import { PhoneNumberItem, type PhoneNumberRow } from "@/components/phone-numbers";
import { pickNumber } from "@/lib/calls/words";
import { campaignRows } from "@/lib/connectors/twilio/a2p";
import { campaignStatus } from "@/lib/connectors/twilio/a2p-checks";
import { settingsForm } from "@/lib/connectors/twilio/numbers";
import { forgetWords, NUMBER_STATE_WORDS, numberWords, oneAddressWords } from "@/lib/connectors/twilio/spec";

const n = (state: "ours" | "elsewhere" | "free", where: string | null = null) => ({ provider_ref: "PN1", e164: "+13125550301", name: "Main line", state, where, action: null });

test("each number of the account says in words whether it is in use here, used elsewhere and where, or free", () => {
  expect(NUMBER_STATE_WORDS).toEqual({ ours: "in use here", elsewhere: "used elsewhere", free: "free" });
  expect(numberWords(n("ours"))).toBe("in use here");
  expect(numberWords(n("free"))).toBe("free");
  expect(numberWords(n("elsewhere", "on the Messaging Service Old app"))).toBe("used elsewhere: on the Messaging Service Old app");
  expect(numberWords(n("elsewhere", "texts go to ghl.example.test"))).toBe("used elsewhere: texts go to ghl.example.test");
  // fix round 1 (review m6): a free number whose calls go elsewhere says so, since a move takes its calls too
  expect(numberWords(n("free", "calls go to ghl.example.test"))).toBe("free: calls go to ghl.example.test");
});

test("fix round 1 (m7c, m7d): the campaign list is read under the key Twilio names; an empty method is never sent back", () => {
  expect(campaignRows({ compliance: [{ campaign_status: "VERIFIED" }] })).toEqual([{ campaign_status: "VERIFIED" }]);
  expect(campaignRows({ campaigns: [{ campaign_status: "FAILED" }], meta: { key: "campaigns" } })).toEqual([{ campaign_status: "FAILED" }]);
  expect(campaignRows({ meta: { key: "compliance" } })).toEqual([]);
  expect(campaignRows(null)).toEqual([]);
  const form = settingsForm({ sms_url: "https://ghl.example.test/sms", sms_method: "", sms_application_sid: "", voice_method: "GET" });
  expect(form).toMatchObject({ SmsUrl: "https://ghl.example.test/sms", SmsApplicationSid: "", VoiceApplicationSid: "", VoiceMethod: "GET" });
  expect(Object.keys(form).filter((key) => key.endsWith("Method"))).toEqual(["VoiceMethod"]);
});

test("a member's call goes from their own number first, then the conversation's, then the default", () => {
  const me = "user-1";
  const numbers = [
    { id: 1, e164: "+13125550101", is_default: true, member_user_id: null },
    { id: 2, e164: "+13125550102", is_default: false, member_user_id: me },
    { id: 3, e164: "+13125550103", is_default: false, member_user_id: "user-2" },
  ];
  expect(pickNumber(numbers, "+13125550103", me)?.id).toBe(2);
  expect(pickNumber(numbers, "+13125550103", "user-3")?.id).toBe(3);
  expect(pickNumber(numbers, null, "user-3")?.id).toBe(1);
  expect(pickNumber(numbers, null)?.id).toBe(1); // no person named: as before
});

test("a shared service's A2P status comes from its campaign as Twilio gives it", () => {
  expect(campaignStatus("VERIFIED")).toBe("approved");
  expect(campaignStatus("IN_PROGRESS")).toBe("submitted");
  expect(campaignStatus("PENDING")).toBe("submitted");
  expect(campaignStatus("FAILED")).toBe("rejected");
  expect(campaignStatus("SUSPENDED")).toBe("suspended");
  expect(campaignStatus(null)).toBe("not_started");
});

test("a service that sends every text to one address is named plainly, with the Console's own words", () => {
  const words = oneAddressWords("GoHighLevel", "ghl.example.test");
  expect(words).toContain("GoHighLevel sends every text it gets to ghl.example.test");
  expect(words).toContain("open Messaging, then Services, then GoHighLevel, then Integration");
  expect(words).toContain("Defer to sender's webhook");
  // fix round 1 (review m6, m4): with no address Twilio drops them; Move here waits until it is switched
  expect(oneAddressWords("GoHighLevel", null)).toContain("GoHighLevel drops every text it gets");
  for (const each of [words, oneAddressWords("GoHighLevel", null)]) expect(each).toContain("Move here is off until then.");
});

test("a number given to a team member says who has it; owners and admins can give it from the row's menu", () => {
  const number: PhoneNumberRow = {
    id: 4, e164: "+13125550301", voice_on: false, forward_to: [], ring_seconds: 20, voicemail_greeting: null, record_calls: false, record_notice: "This call may be recorded.",
    transcribe_calls: false, label: null, number_type: null, is_default: true, member_user_id: "user-2",
  };
  const team = [{ userId: "user-2", email: "rolando@example.test" }];
  const row = (admin: boolean, n: PhoneNumberRow = number) =>
    renderToStaticMarkup(createElement(PhoneNumberItem, { clientId: 7, number: n, admin, editable: admin, business: "Acme", hipaa: false, abroad: false, team }));
  expect(row(false)).toContain("Given to rolando@example.test");
  expect(row(true, { ...number, member_user_id: null })).not.toContain("Given to");
});

test("the Connections card points to Settings, Phone numbers for the account's numbers: one list, not two", () => {
  const html = renderToStaticMarkup(
    ConnectionsPanel({ facts: { connections: [{ provider: "twilio", status: "connected", last_error_code: null }], endpoints: [], numbers: ["+13125550188"], packKey: "hvac" }, clientId: 7, admin: true }),
  );
  expect(html).toContain("Manage phone numbers");
  expect(html).not.toContain("Numbers in this Twilio account");
  expect(html).not.toContain("Reading the numbers in this Twilio account");
  expect(html).not.toContain("Use these numbers");
});

test("fix round 2 (re-review N2): Clear asks first, saying where a gone number's texts went and what Clear forgets", () => {
  expect(forgetWords("+13125550302", "ghl.example.test")).toBe(
    "Forget what +13125550302 had before? Its texts went to ghl.example.test. If it is still in another Twilio account, connect that account here and press Move back instead.",
  );
  expect(forgetWords("+13125550302", null)).toBe("Forget what +13125550302 had before? If it is still in another Twilio account, connect that account here and press Move back instead.");
});
