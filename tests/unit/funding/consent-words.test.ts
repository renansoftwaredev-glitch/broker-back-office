import { describe, expect, test } from "vitest";
import { consentLines, doneLine, NO_SHARING, OPT_OUT_KEYS, optOutsDone, optOutWords, scopeWords } from "@/components/funding/consent-words";
import { claimProblems } from "@/lib/funding/claims";
import type { ConsentInForce, GivenAuthorization } from "@/lib/data/funding-consents";

// F1-7 (funding spec §7): the "Consent and permissions" card's rules. Which consent rows show (all six channels and purposes, in force or
// not recorded), the scope of each authorization in words (§7.4), and which of the four opt-outs is already done (its button then hides).

const consent = (channel: string, purpose: string, status: string, since = "2026-10-30T16:00:00Z"): ConsentInForce => ({
  channel,
  purpose,
  status,
  since,
  source: "document link",
  evidence: "authorization #7",
});
const grant = (kind: GivenAuthorization["kind"], scope: Record<string, unknown>, inForce = true): GivenAuthorization => ({
  id: 1,
  kind,
  label: kind,
  scope,
  textId: 3,
  version: 2,
  givenOn: "2026-10-30T16:00:00Z",
  revokedOn: inForce ? null : "2026-11-01T16:00:00Z",
  inForce,
});
// the member reads with money access by default, and can read no lender's name
const facts = (business: string, more: { money?: boolean; lenders?: Map<number, string> } = {}) => ({ business, money: true, lenders: new Map<number, string>(), ...more });

describe("consentLines", () => {
  test("every channel and purpose shows, in the opt-outs' order, each with the state in force or not recorded", () => {
    const lines = consentLines([consent("sms", "transactional", "granted"), consent("email", "marketing", "revoked")]);
    expect(lines.map((l) => [l.label, l.state])).toEqual([
      ["Emails about their file", "Not recorded"],
      ["Emails about other funding", "Stopped"],
      ["Texts about their file", "Agreed"],
      ["Marketing texts", "Not recorded"],
      ["Calls about their file", "Not recorded"],
      ["Calls about other funding", "Not recorded"],
    ]);
    expect(lines[2]).toMatchObject({ since: "2026-10-30T16:00:00Z", source: "document link", evidence: "authorization #7" });
    expect(lines[0]).toMatchObject({ since: null, source: null, evidence: null });
  });
});

describe("scopeWords (§7.4)", () => {
  test("a class grant to share says the lenders the business chooses with them, then the rest of its scope", () =>
    expect(scopeWords(grant("data_sharing", { lender_classes: ["Banks and SBA lenders"], data_classes: ["Bank statements"] }), facts("Brightline Funding"))).toEqual([
      "Business lenders Brightline Funding chooses with you",
      "Documents and information shared: Bank statements",
      "Kinds of lender: Banks and SBA lenders",
    ]));
  test("a lender grant names each lender", () =>
    expect(scopeWords(grant("data_sharing", { lender_ids: [4, 5], lender_names: ["Harbor Capital", "Example Capital (Demo)"] }), facts("Brightline Funding"))).toEqual([
      "Harbor Capital, Example Capital (Demo)",
    ]));
  test("another kind says its scope as the link said it; a kind with no scope says nothing", () => {
    expect(scopeWords(grant("credit_pull", { pull_type: "soft", lender_ids: [4], lender_names: ["Harbor Capital"] }), facts("B"))).toEqual([
      "Check my credit for: Harbor Capital",
      "Credit check: Soft pull",
    ]);
    expect(scopeWords(grant("fee_terms", { fee_bp: 300, fee_basis: "funded_amount" }), facts("B"))).toEqual(["Our fee for each deal: 3% of the amount funded, billed only after that deal is funded"]);
    expect(scopeWords(grant("texts", {}), facts("B"))).toEqual([]);
  });
  test("a scope that cannot be said in full says nothing more than the lenders (fail closed)", () =>
    expect(scopeWords(grant("data_sharing", { lender_classes: ["Banks and SBA lenders"], odd: 1 }), facts("B"))).toEqual(["Business lenders B chooses with you"]));

  // fix round 1 (EN672 I1): the fee is money data, so a member without money access never reads it; the rest of the scope still shows
  test("the fee shows only to a member with money access; without it the fee line says so, with no fee words", () => {
    const fee = grant("fee_terms", { fee_bp: 300, fee_basis: "funded_amount" });
    expect(scopeWords(fee, facts("B", { money: false }))).toEqual(["Our fee for each deal: shown to people with money access"]);
    expect(scopeWords(fee, facts("B", { money: false })).join(" ")).not.toMatch(/3%|funded_amount|amount funded/);
    expect(scopeWords(grant("fee_terms", { fee_cents: 150000 }), facts("B", { money: false })).join(" ")).not.toMatch(/1,500|\$/);
    expect(scopeWords(grant("credit_pull", { pull_type: "soft" }), facts("B", { money: false }))).toEqual(["Credit check: Soft pull"]);
  });

  // fix round 1 (EN672 M2): the class sentence is for a class grant only; a lender grant names each lender, else "a named lender"
  test("a lender grant with ids only names each lender as the member reads it, and 'a named lender' for one it cannot read", () => {
    const lenders = new Map([[4, "Harbor Capital"]]);
    expect(scopeWords(grant("data_sharing", { lender_ids: [4, 9] }), facts("B", { lenders }))).toEqual(["Harbor Capital, a named lender"]);
    expect(scopeWords(grant("data_sharing", { lender_ids: [9] }), facts("B", { lenders }))).toEqual(["a named lender"]);
    expect(scopeWords(grant("data_sharing", { lender_names: ["Harbor Capital", " "] }), facts("B"))).toEqual(["Harbor Capital, a named lender"]);
    expect(scopeWords(grant("data_sharing", { lender_ids: [] }), facts("B"))).toEqual(["a named lender"]);
    for (const scope of [{ lender_ids: [9] }, { lender_ids: "4" }, { lender_names: [] }]) expect(scopeWords(grant("data_sharing", scope), facts("B")).join(" ")).not.toContain("chooses with you");
  });
  test("a lender grant says the names the client was shown, before the names read now", () =>
    expect(scopeWords(grant("data_sharing", { lender_ids: [4], lender_names: ["Harbor Capital LLC"] }), facts("B", { lenders: new Map([[4, "Harbor"]]) }))).toEqual(["Harbor Capital LLC"]));
});

describe("optOutsDone", () => {
  const none = optOutsDone([], [], []);
  test("with nothing recorded, emails, texts and calls can be stopped; sharing has nothing to stop", () => expect(none).toEqual({ emails: false, texts: false, calls: false, sharing: true }));
  test("emails: done once email marketing in force is stopped", () => {
    expect(optOutsDone([consent("email", "marketing", "revoked")], [], []).emails).toBe(true);
    expect(optOutsDone([consent("email", "marketing", "granted"), consent("email", "transactional", "revoked")], [], []).emails).toBe(false);
  });
  test("texts and calls: done once Do not disturb is on for the channel and no consent on it is in force as agreed", () => {
    expect(optOutsDone([consent("sms", "transactional", "revoked")], ["sms"], []).texts).toBe(true);
    expect(optOutsDone([consent("sms", "transactional", "granted")], ["sms"], []).texts).toBe(false);
    expect(optOutsDone([consent("sms", "transactional", "revoked")], ["voice"], []).texts).toBe(false);
    expect(optOutsDone([], ["voice"], []).calls).toBe(true);
    expect(optOutsDone([consent("voice", "marketing", "granted")], ["voice"], []).calls).toBe(false);
  });
  test("sharing: done while no sharing grant is in force", () => {
    expect(optOutsDone([], [], [grant("data_sharing", {}, true)]).sharing).toBe(false);
    expect(optOutsDone([], [], [grant("data_sharing", {}, false), grant("credit_pull", {}, true)]).sharing).toBe(true);
  });
});

// fix round 1 (EN672 M3): "stopped" only when a sharing permission was given and has ended; with none ever given, none was agreed
test("an opt-out in force says what is true: sharing never given says none was agreed, not that it stopped", () => {
  const sharing = optOutWords("sharing", "Dana");
  expect(doneLine("sharing", sharing, [])).toBe(NO_SHARING);
  expect(doneLine("sharing", sharing, [grant("credit_pull", {}, true)])).toBe(NO_SHARING);
  expect(doneLine("sharing", sharing, [grant("data_sharing", {}, false)])).toBe("Sharing with lenders is stopped.");
  expect(doneLine("texts", optOutWords("texts", "Dana"), [])).toBe("Texts are stopped.");
  expect(NO_SHARING).toBe("No sharing with lenders was agreed.");
  expect(claimProblems(NO_SHARING)).toEqual([]);
});

test("each opt-out's words say what stops, in plain words with no claim or tool word", () => {
  const words = OPT_OUT_KEYS.map((key) => optOutWords(key, "Dana Reyes"));
  expect(words.map((w) => w.label)).toEqual(["Stop emails about other funding", "Stop texts", "Stop calls", "Stop sharing with lenders"]);
  for (const w of words) {
    expect(w.title).toContain("Dana Reyes");
    for (const text of [w.label, w.title, w.body, w.action, w.done]) expect(claimProblems(text), text).toEqual([]);
  }
  expect(optOutWords("emails", "Dana").body).toContain("Emails about their own file still go");
});
