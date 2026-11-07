import { describe, expect, test } from "vitest";
import { consentLines, OPT_OUT_KEYS, optOutsDone, optOutWords, scopeWords } from "@/components/funding/consent-words";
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
    expect(scopeWords(grant("data_sharing", { lender_classes: ["Banks and SBA lenders"], data_classes: ["Bank statements"] }), "Brightline Funding")).toEqual([
      "Business lenders Brightline Funding chooses with you",
      "Documents and information shared: Bank statements",
      "Kinds of lender: Banks and SBA lenders",
    ]));
  test("a lender grant names each lender", () =>
    expect(scopeWords(grant("data_sharing", { lender_ids: [4, 5], lender_names: ["Harbor Capital", "Example Capital (Demo)"] }), "Brightline Funding")).toEqual([
      "Harbor Capital, Example Capital (Demo)",
    ]));
  test("another kind says its scope as the link said it; a kind with no scope says nothing", () => {
    expect(scopeWords(grant("credit_pull", { pull_type: "soft", lender_ids: [4], lender_names: ["Harbor Capital"] }), "B")).toEqual([
      "Check my credit for: Harbor Capital",
      "Credit check: Soft pull",
    ]);
    expect(scopeWords(grant("fee_terms", { fee_bp: 300, fee_basis: "funded_amount" }), "B")).toEqual(["Our fee for each deal: 3% of the amount funded, billed only after that deal is funded"]);
    expect(scopeWords(grant("texts", {}), "B")).toEqual([]);
  });
  test("a scope that cannot be said in full says nothing more than the lenders (fail closed)", () =>
    expect(scopeWords(grant("data_sharing", { lender_classes: ["Banks and SBA lenders"], odd: 1 }), "B")).toEqual(["Business lenders B chooses with you"]));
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

test("each opt-out's words say what stops, in plain words with no claim or tool word", () => {
  const words = OPT_OUT_KEYS.map((key) => optOutWords(key, "Dana Reyes"));
  expect(words.map((w) => w.label)).toEqual(["Stop emails about other funding", "Stop texts", "Stop calls", "Stop sharing with lenders"]);
  for (const w of words) {
    expect(w.title).toContain("Dana Reyes");
    for (const text of [w.label, w.title, w.body, w.action, w.done]) expect(claimProblems(text), text).toEqual([]);
  }
  expect(optOutWords("emails", "Dana").body).toContain("Emails about their own file still go");
});
