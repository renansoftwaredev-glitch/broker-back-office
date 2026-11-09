import { createHash } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { ApplicationSteps } from "@/components/funding/apply/application-steps";
import { heldGroups } from "@/components/funding/apply/steps";
import { claimProblems } from "@/lib/funding/claims";
import { INTAKE_WORDS } from "@/lib/funding/intake";
import { disclosureSha256, disclosureText } from "@/lib/signing/disclosure";
import type { LinkAuthorization, LinkDocument } from "@/lib/vault/link";
import { textOf } from "../actions/fake-supabase";

// Steps 2 to 5 of the online application inside the portal link (Task F1-4, funding spec §11, §12, §13.4, §17.4, §20): the same layout as
// step 1, the side route and five dots with "Step N of 5", one card per step with Back and Continue, Save and finish later in the header
// (C417); step 2's held boxes (C419, EN673 (4)); step 4's upload cards and secure details; step 5's page to sign, showing exactly
// disclosureText(...) (C425: its SHA-256 is the recorded consent).

const DISCLOSURE = disclosureText({ name: "Trifecta Funding", replyTo: "office@trifecta.example" });
const doc = (requestId: number, title: string, status: LinkDocument["status"] = "needed"): LinkDocument => ({ requestId, title, status, reason: null, plainText: false });
const box = (requestId: number, kind: LinkAuthorization["kind"], title: string, body: string): LinkAuthorization => ({
  requestId,
  kind,
  title,
  body,
  scope: { details: [{ label: "Credit check", value: "Soft pull" }], figures: [] },
  done: false,
});
type Props = Parameters<typeof ApplicationSteps>[0];
const BASE: Props = {
  business: "Trifecta Funding",
  logoUrl: null,
  startAt: 2,
  answers: {
    legal_name: "Brightline Plumbing LLC",
    dba: null,
    entity_type: "LLC",
    industry: "Plumbing",
    state: "FL",
    started: "2023-08",
    monthly_sales_cents: 9_000_000,
    existing_advances: 1,
    credit_range: "700-749",
    amount_cents: 6_000_000,
    use_of_funds: "A second van",
    needed_by: null,
    product: null,
  },
  summary: { lenders: 2, minMonths: 6, maxMinMonths: 24, minMonthlyRevenueCents: 1_000_000, minScore: 550, minMaxPositions: 0, excludedStates: [], excludedIndustries: [] },
  held: heldGroups([
    { channel: "email", purpose: "marketing", since: "2026-11-08T10:00:00Z" },
    { channel: "voice", purpose: "marketing", since: "2026-11-08T10:00:00Z" },
    { channel: "sms", purpose: "transactional", since: "2026-11-08T10:00:00Z" },
  ]),
  documents: [doc(2, "Business bank statements, last 3 months, all pages"), doc(3, "A photo ID for each owner")],
  helpers: { 2: "The PDFs your bank gives you, every page.", 3: "A driver's license or passport, front and back." },
  details: { asked: true, done: false, onFile: { ssn: true, itin: false, dob: false, ein: false } },
  boxes: [
    box(4, "data_sharing", "Share my application", "Send it, with my bank statements, to business lenders for this request."),
    box(5, "credit_pull", "A soft credit check on me", "It does not change my credit score."),
  ],
  disclosure: DISCLOSURE,
  today: "Nov 8, 2026",
  todayIso: "2026-11-08",
  footer: { line: "Trifecta Funding LLC · 1 Main St · (312) 555-0100", privacyUrl: null, preferences: { emailMarketing: null, texts: null }, canClose: true },
};
const render = (props: Partial<Props> = {}) => renderToStaticMarkup(createElement(ApplicationSteps, { ...BASE, ...props }));
const current = (html: string) => html.match(/<li[^>]*aria-current="step"[^>]*>(?:(?!<\/li>)[\s\S])*<\/li>/)?.[0] ?? "";

describe("every step 2 to 5: the layout, the route, Save and finish later", () => {
  test.each([
    [2, "Your business"],
    [3, "What you need"],
    [4, "Bank statements"],
    [5, "Review and sign"],
  ] as const)("step %i: its card and the route say %s, with Step %i of 5 on a phone and Save and finish later in the header", (n, name) => {
    const html = render({ startAt: n });
    expect(textOf(current(html))).toContain(name);
    expect(textOf(html)).toContain(`Step ${n} of 5`);
    expect(html).toMatch(/<header(?:(?!<\/header>)[\s\S])*Save and finish later(?:(?!<\/header>)[\s\S])*<\/header>/);
    expect(html).toMatch(/<ol[^>]*aria-label="Application steps"/);
    expect(claimProblems(textOf(html))).toEqual([]);
  });
  test("step 2 has Continue and no Back (step 1 is done); later steps have both", () => {
    expect(textOf(render({ startAt: 2 }))).not.toMatch(/\bBack\b/);
    for (const n of [3, 4] as const) for (const words of ["Back", "Continue"]) expect(textOf(render({ startAt: n })), `${n} ${words}`).toContain(words);
  });
});

describe("step 2, Your business", () => {
  const html = render({ startAt: 2 });
  test("its title, its line, the answers so far and the notes under the answers they concern, tied to them", () => {
    expect(html).toMatch(/<h2[^>]*>Your business<\/h2>/);
    expect(textOf(html)).toContain("Lenders ask these first. A note appears under an answer when it changes which lenders can help.");
    expect(html).toMatch(/value="Brightline Plumbing LLC"/);
    const note = "That is common. Some lenders only take businesses with none, so we leave them out.";
    const id = html.match(new RegExp(`<p[^>]*id="([^"]+)"[^>]*>(?:(?!</p>).)*${note}`, "s"))?.[1];
    expect(id).toBeDefined();
    expect(html).toMatch(new RegExp(`<input[^>]*aria-describedby="[^"]*\\b${id}\\b[^"]*"[^>]*name="existing_advances"|<input[^>]*name="existing_advances"[^>]*aria-describedby="[^"]*\\b${id}\\b`));
    expect(textOf(html)).toContain("3 years 3 months. Every lender we work with takes businesses this age.");
  });
  test("C419: the boxes held from step 1, each ticked and in its own words, with §10's opt-in words on the text box", () => {
    const held = html.match(/<fieldset(?:(?!<\/fieldset>)[\s\S])*You ticked these when you started(?:(?!<\/fieldset>)[\s\S])*<\/fieldset>/)?.[0] ?? "";
    expect(textOf(held)).toContain(INTAKE_WORDS.marketing);
    expect(textOf(held)).toContain("Text me status updates about this application. Message and data rates may apply. Reply STOP to stop. Not required to apply.");
    expect(held.match(/<input[^>]*type="checkbox"[^>]*checked/g)).toHaveLength(2);
  });
  test("no held boxes, no fieldset", () => expect(render({ startAt: 2, held: [] })).not.toContain("You ticked these when you started"));
});

describe("step 4, Bank statements", () => {
  const html = render({ startAt: 4 });
  test("one upload card per item the link asks, the statements first, each with its helper line", () => {
    const cards = [...html.matchAll(/<li class="card[^"]*"[^>]*>(?:(?!<\/li>)[\s\S])*<\/li>/g)].map((m) => textOf(m[0]));
    expect(cards[0]).toContain("Business bank statements, last 3 months, all pages");
    expect(cards[0]).toContain("The PDFs your bank gives you, every page.");
    expect(cards[1]).toContain("A photo ID for each owner");
  });
  test("§13.4: the secure details card; a number on file is never shown, only said to be on file", () => {
    const text = textOf(html);
    expect(text).toContain("Your identity numbers (secure)");
    expect(text).toContain("We already have this on file. Enter it again only if it changed.");
    for (const name of ["ssn", "itin", "dob", "ein"]) expect(html).toMatch(new RegExp(`name="${name}"[^>]*autocomplete="off"|autocomplete="off"[^>]*name="${name}"`, "i"));
    expect(html).toMatch(/<form[^>]*method="post"(?:(?!<\/form>)[\s\S])*name="ssn"/); // never a GET: no number in a URL
  });
});

describe("step 5, Review and sign: a page to sign", () => {
  const html = render({ startAt: 5 });
  const text = textOf(html);
  test("Application for business funding, with the business and the amount, Review answers, the boxes, the e-records line", () => {
    expect(html).toMatch(/<h2[^>]*>Application for business funding<\/h2>/);
    expect(text).toContain("Brightline Plumbing LLC · $60,000");
    expect(html).toMatch(/<summary[^>]*>(?:(?!<\/summary>)[\s\S])*Review answers/);
    for (const words of ["Share my application", "A soft credit check on me", "I agree to use electronic records and signatures for this application."]) expect(text).toContain(words);
    expect(html.match(/<input[^>]*type="checkbox"[^>]*name="requestIds"/g)).toHaveLength(2);
  });
  test("the typed name in a script face over a rule labelled Signature: type your full name; the date; the small print; Sign and send", () => {
    expect(html).toMatch(/<label[^>]*for="sign-name"[^>]*>(?:(?!<\/label>)[\s\S])*Signature: type your full name/);
    expect(html).toMatch(/<input[^>]*id="sign-name"[^>]*class="[^"]*font-heading[^"]*italic|<input[^>]*class="[^"]*font-heading[^"]*italic[^"]*"[^>]*id="sign-name"/);
    expect(text).toContain("Nov 8, 2026");
    expect(text).toContain("This is an application, not an approval. Each lender decides on its own and states its own terms. We record the time and this device with your signature.");
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>(?:(?!<\/button>)[\s\S])*Sign and send/);
  });
  test("C425: What this means shows exactly disclosureText(...), whose SHA-256 is the consent signing records", () => {
    const shown = [...(html.match(/<details[^>]*id="sign-disclosure"[^>]*>(?:(?!<\/details>)[\s\S])*<\/details>/)?.[0] ?? "").matchAll(/<li>((?:(?!<\/li>)[\s\S])*)<\/li>/g)].map((m) =>
      m[1]!.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&"),
    );
    expect(shown).toEqual(DISCLOSURE);
    expect(createHash("sha256").update(shown.join("\n"), "utf8").digest("hex")).toBe(disclosureSha256(DISCLOSURE));
  });
});
