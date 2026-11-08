import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { ConsentCard } from "@/components/funding/consent-card";
import type { FundingConsents, GivenAuthorization } from "@/lib/data/funding-consents";
import { textOf } from "../actions/fake-supabase";

// Task F1-7b (C422): a funding contact's consents and permissions show once, on the consent card, and every action the page's older
// sections held stays on it: the contact's other rules (the consent history, Record consent, Do not disturb, drawn by the page) after the
// channels, and Revoke on each permission while it is in force (FR25: a revoked one has nothing left to revoke).
const grant = (id: number, inForce: boolean): GivenAuthorization => ({
  id,
  kind: "texts",
  label: "Text messages",
  scope: {},
  textId: null,
  version: null,
  givenOn: "2026-10-30T16:00:00Z",
  revokedOn: inForce ? null : "2026-11-01T16:00:00Z",
  inForce,
});
const card = (ledger: FundingConsents, rules = createElement("p", null, "The contact's other rules")) =>
  renderToStaticMarkup(
    createElement(ConsentCard, {
      contactId: 5,
      name: "Dana Reyes",
      business: "Trifecta Funding",
      money: true,
      lenders: new Map(),
      timeZone: "America/Chicago",
      ledger,
      dnd: [],
      texts: new Map(),
      rules,
    }),
  );

test("each permission in force can be revoked from the card; a revoked one cannot", () => {
  const html = card({ consents: [], authorizations: [grant(11, true), grant(12, false)] });
  expect(html).toContain('id="revoke_note_11"');
  expect(textOf(html)).toContain("Note on revoking Text messages (optional)");
  expect(textOf(html)).toContain("Record the revocation");
  expect(html).not.toContain('id="revoke_note_12"');
});

// C436 (F1-7b review M2): a revoked permission draws no Revoke area, so no empty status line and no gap under it
test("a revoked permission has no Revoke area and no empty status line", () => {
  const statuses = (html: string) => (html.match(/role="status"/g) ?? []).length;
  const revoked = card({ consents: [], authorizations: [grant(12, false)] });
  const inForce = card({ consents: [], authorizations: [grant(11, true)] });
  expect(statuses(inForce) - statuses(revoked)).toBe(1); // the one in force has its status line; the revoked one none
  const area = (html: string) => (html.match(/max-md:\[&amp;_button\]:h-11/g) ?? []).length; // the Revoke area's wrapper
  expect(area(inForce) - area(revoked)).toBe(1);
});

test("the contact's other rules show after every channel and before the permissions", () => {
  const text = textOf(card({ consents: [], authorizations: [] }));
  const at = (words: string) => text.indexOf(words);
  expect(at("The contact's other rules")).toBeGreaterThan(at("Calls about other funding"));
  expect(at("Calls about other funding")).toBeGreaterThan(-1);
  expect(at("Permissions given")).toBeGreaterThan(at("The contact's other rules"));
});
