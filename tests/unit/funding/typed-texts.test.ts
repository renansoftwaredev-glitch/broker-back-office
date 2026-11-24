// F2-N fix round 1 (Rulings EN962, EN968): the words a funding account's texts meet. A person's own text goes to anyone who agreed to
// texts unless it reads as an offer (the send gate's FUNDING_TEXT_OFFER, funding_f2_n_fix_1.test.sql); the forms say the rule before Send.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({}) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), unstable_rethrow() {}, redirect() {} }));

import { SendMessageForm } from "@/components/request-payment";
import { reasonText } from "@/lib/automation/describe";
import { oneOffWords } from "@/lib/automation/one-off";
import { textOf } from "../actions/fake-supabase";

test("a funding text that reads as an offer is refused in plain words, with the email offer when the contact has an address", () => {
  expect(oneOffWords({ ok: false, code: "FUNDING_TEXT_OFFER", emailInstead: false }, "sms", "America/Chicago")).toBe("Send offers and amounts by email, not text.");
  expect(oneOffWords({ ok: false, code: "FUNDING_TEXT_OFFER", emailInstead: true }, "sms", "America/Chicago")).toBe(
    "Send offers and amounts by email, not text. Send it by email instead?",
  );
  // fix round 2 (re-review M3): with what tripped it, the gate's first match
  expect(oneOffWords({ ok: false, code: "FUNDING_TEXT_OFFER", key: "50,000", emailInstead: false }, "sms", "America/Chicago")).toBe(
    'Send offers and amounts by email, not text. (It mentions "50,000".)',
  );
});

// review I2: the code fires for credit repair and for a client with no provider it may use (no sending row, or one set to Telnyx)
test("SMS_PROVIDER_NOT_ALLOWED says both cases", () => {
  expect(reasonText("SMS_PROVIDER_NOT_ALLOWED")).toBe("texting is not set up with a provider this client may use (credit repair texts go only through GoHighLevel)");
});

test("the contact page's Send a message says the funding rule; credit repair keeps its own", () => {
  const form = (funding: boolean) => textOf(renderToStaticMarkup(createElement(SendMessageForm, { contactId: 1, hasPhone: true, statusOnly: true, funding })));
  expect(form(true)).toContain("Texts go only to people who agreed to texts. Send offers and amounts by email.");
  expect(form(true)).not.toContain("status updates only");
  expect(form(false)).toContain("Texts to this client's contacts are status updates only. Send offers by email.");
});
