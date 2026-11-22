// Ruling EN962 (F2-N): the sending rules' "Text through". A funding account chooses Twilio or GoHighLevel, as every other pack, and is
// told its texts are status updates and reminders only; credit repair is offered GoHighLevel only, as before.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({}) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), unstable_rethrow() {}, redirect() {} }));

import { type SendingRules, SendingRulesForm } from "@/components/sending-rules-form";
import { textOf } from "../actions/fake-supabase";

const rules: SendingRules = {
  quiet_start: "09:00", quiet_end: "20:00", sunday_start: "12:00", marketing_sms_per_day: 3, sms_per_day: 5, hold_all: false,
  held_workflow_ids: [], sms_provider: "twilio", email_provider: "gmail", ai_cap_cents: 2000,
};
const form = (props: { statusOnly?: boolean; ghlOnly?: boolean; admin?: boolean } = {}) =>
  renderToStaticMarkup(createElement(SendingRulesForm, { clientId: 7, rules, workflows: [], heldInDeleted: [], admin: props.admin ?? true, statusOnly: props.statusOnly, ghlOnly: props.ghlOnly }));
const choices = (html: string) => {
  const select = /<select[^>]*id="sms_provider"[^>]*>([\s\S]*?)<\/select>/.exec(html)?.[1] ?? "";
  return [...select.matchAll(/<option[^>]*value="([^"]*)"/g)].map((m) => m[1]);
};

test("a funding account chooses Twilio or GoHighLevel, its stored choice selected, and is told what its texts are for", () => {
  const html = form({ statusOnly: true });
  expect(choices(html)).toEqual(["twilio", "ghl"]);
  expect(html).toMatch(/<option[^>]*value="twilio"[^>]*selected/);
  // fix round 2 (re-review I2; Ruling EN968): the team's own texts go too
  expect(textOf(html)).toContain(
    "Funding texts are your team's own texts to people who agreed to texts, status updates and appointment reminders. Offers and amounts go by email.",
  );
  expect(textOf(html)).not.toContain("GoHighLevel only");
});

test("a credit-repair account is offered GoHighLevel only; a home-services one both, with no hint", () => {
  const credit = form({ statusOnly: true, ghlOnly: true });
  expect(choices(credit)).toEqual(["ghl"]);
  expect(textOf(credit)).toContain("Credit repair texts go through GoHighLevel only, and only for status, document, stip and appointment messages.");
  const hvac = form();
  expect(choices(hvac)).toEqual(["twilio", "ghl"]);
  expect(textOf(hvac)).not.toMatch(/Funding texts|Credit repair texts/);
});
