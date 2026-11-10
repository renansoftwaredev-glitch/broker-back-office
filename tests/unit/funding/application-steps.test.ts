import { createHash } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { ApplicationSteps } from "@/components/funding/apply/application-steps";
import { boxesWords, SignStep, signRefusal } from "@/components/funding/apply/sign-step";
import { heldGroups } from "@/components/funding/apply/steps";
import { claimProblems } from "@/lib/funding/claims";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { INTAKE_WORDS } from "@/lib/funding/intake";
import { type ApplicationAnswers, applicationText, CERTIFICATION } from "@/lib/funding/application-pdf";
import { disclosureSha256, PORTAL_DISCLOSURE_VERSION, portalDisclosureText } from "@/lib/signing/disclosure";
import { type LinkAuthorization, type LinkDocument, signedApplicationText } from "@/lib/vault/link";
import { textOf } from "../actions/fake-supabase";

// Steps 2 to 5 of the online application inside the portal link (Task F1-4, funding spec §11, §12, §13.4, §17.4, §20): the same layout as
// step 1, the side route and five dots with "Step N of 5", one card per step with Back and Continue, Save and finish later in the header
// (C417); step 2's held boxes (C419, EN673 (4)); step 4's upload cards and secure details; step 5's page to sign, showing exactly portal
// signing's own disclosure (C425, C448: its SHA-256 is the recorded consent) and every line the signed text keeps (C460).

const DISCLOSURE = portalDisclosureText({ name: "Trifecta Funding", email: "office@trifecta.example", phone: "(312) 555-0100" });
// Task F1-10, C460: the application's own words, as its PDF prints them (owners and shares, identity numbers as their last 4 only, the
// certification), the lines the sign route keeps with the signature
const SIGNED_ANSWERS: ApplicationAnswers = {
  business: { legalName: "Brightline Plumbing LLC", dba: null, entityType: "LLC", industry: "Plumbing", state: "FL", startedOn: "2023-08-01", ein: "6789" },
  owners: [
    { name: "Dana Applyfield", email: "dana@example.com", phone: "+14075550186", percent: 70, applicant: true, ssn: "4321", itin: null },
    { name: "Sam Partner", email: "sam@example.com", phone: null, percent: 30, applicant: false, ssn: null, itin: null },
  ],
  need: { amountCents: 6_000_000, product: "Term loan", useOfFunds: "A second van", neededBy: null },
  stated: { monthlySalesCents: 9_000_000, existingAdvances: 1, creditRange: "700-749" },
};
const DOCUMENT = applicationText(SIGNED_ANSWERS, "Trifecta Funding");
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
  document: DOCUMENT,
  certification: CERTIFICATION,
  today: "Nov 8, 2026",
  todayIso: "2026-11-08",
  shown: "0".repeat(64),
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
  test("C425, C448: What this means shows exactly portal signing's own disclosure (version 3), whose SHA-256 is the consent signing records", () => {
    const shown = [...(html.match(/<details[^>]*id="sign-disclosure"[^>]*>(?:(?!<\/details>)[\s\S])*<\/details>/)?.[0] ?? "").matchAll(/<li>((?:(?!<\/li>)[\s\S])*)<\/li>/g)].map((m) =>
      m[1]!.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&"),
    );
    expect(PORTAL_DISCLOSURE_VERSION).toBe(3);
    expect(shown).toEqual(DISCLOSURE);
    expect(createHash("sha256").update(shown.join("\n"), "utf8").digest("hex")).toBe(disclosureSha256(DISCLOSURE));
    // no screen promises a control the portal lacks (C448): the signer link's "Ask for paper instead" is not on this page
    expect(text).not.toContain("Ask for paper instead");
    expect(text).toContain("email office@trifecta.example or call (312) 555-0100 to ask for paper instead");
  });

  // Task F1-10, C460 (release condition): the signer agrees to no word the page did not show. Every line the sign route keeps with the
  // signature (signedApplicationText: the document's own lines, each box with its scope, the e-records line and What this means, the small
  // print) is on the page; the certification sits above the signature, outside any fold.
  test("C460: every line of the text kept at sign is on the page, the owners, the masked identity numbers and the certification included", () => {
    const shown = textOf(html.replace(/<\/dt>\s*<dd[^>]*>/g, ": "));
    const kept = signedApplicationText(DOCUMENT, BASE.boxes.map((b) => ({ title: b.title, body: b.body, scope: b.scope })), DISCLOSURE);
    for (const line of ["Sam Partner: 30%", "SSN: on file, ending 4321", "EIN: on file, ending 6789", CERTIFICATION]) expect(kept).toContain(line);
    for (const line of kept) expect(shown, line).toContain(textOf(line));
    expect(textOf(html.replace(/<details[\s\S]*?<\/details>/g, ""))).toContain(CERTIFICATION);
    expect(html).not.toMatch(/\d{3}-?\d{2}-?4321/); // only the last 4, as the PDF prints it
  });

  test("C460: Review answers holds the application's own words, line by line, in the PDF's order", () => {
    const review = html.match(/<details(?:(?!<\/details>)[\s\S])*Review answers(?:(?!<\/details>)[\s\S])*<\/details>/)?.[0] ?? "";
    const lines = [...review.matchAll(/<p[^>]*>((?:(?!<\/p>)[\s\S])*)<\/p>/g)].map((m) => textOf(m[1]!).trim());
    expect(lines).toEqual(DOCUMENT.map((line) => textOf(line).trim()));
  });

  test("C460: while the page reloads the application's words (after a step's answers changed), Sign and send waits", () => {
    const sign = (waiting: boolean) =>
      renderToStaticMarkup(
        createElement(SignStep, { titleRef: null, heading: "", document: DOCUMENT, certification: CERTIFICATION, boxes: [], disclosure: DISCLOSURE, today: "Nov 8, 2026", shown: "0".repeat(64), waiting, onBack: () => {}, onChanged: () => {} }),
      );
    const submit = /<button[^>]*type="submit"[^>]*disabled=""[^>]*>(?:(?!<\/button>)[\s\S])*Sign and send/;
    expect(sign(true)).toMatch(submit);
    expect(sign(false)).not.toMatch(submit);
  });

  // Task F1-8 (C472): the hash of exactly the lines the page shows (page.tsx's shownHash of the very arrays it renders) goes with Sign and
  // send; the sign route refuses a page whose lines changed since (409 CHANGED), and the page says so in its own words, then loads them again
  test("C472: the form carries the hash of the lines shown, posted with Sign and send; a changed page is said in the page's words", () => {
    const shown = "3f".repeat(32);
    const step = renderToStaticMarkup(
      createElement(SignStep, { titleRef: null, heading: "", document: DOCUMENT, certification: CERTIFICATION, boxes: [], disclosure: DISCLOSURE, today: "Nov 8, 2026", shown, onBack: () => {}, onChanged: () => {} }),
    );
    expect(step).toMatch(/<form[^>]*>(?:(?!<\/form>)[\s\S])*<input type="hidden" name="shown" value="(?:3f){32}"\/>/);
    expect(render({ startAt: 5, shown })).toContain(`<input type="hidden" name="shown" value="${shown}"/>`);
    expect(LINK_COPY.signChanged).toBe("This page changed. Check the application again, then sign.");
    expect(claimProblems(LINK_COPY.signChanged)).toEqual([]);
  });

  // Task F1-11 (C478, lane 2's line; F1-8's review, the C472 note): a permission box added after the page loaded answers 409 BOXES, so the
  // page loads its lines again as it does on CHANGED, and the new box is shown, unticked, before Sign and send can go through
  test("C478: BOXES and CHANGED load the page's lines again; every other refusal leaves them, each in the page's words", () => {
    expect(signRefusal("BOXES", "x")).toEqual({ words: LINK_COPY.signBoxesChanged, field: null, reload: true }); // fix round 1 (B4): neutral until the reload shows
    expect(signRefusal("CHANGED", "x")).toEqual({ words: LINK_COPY.signChanged, field: null, reload: true });
    expect(signRefusal("NAME", "x")).toEqual({ words: LINK_COPY.signName, field: "sign-name", reload: false });
    expect(signRefusal("E_RECORDS", "x")).toEqual({ words: LINK_COPY.signERecords, field: "sign-erecords", reload: false });
    for (const code of ["invalid", "CLOSED", "SIGNED"]) expect(signRefusal(code, "x"), code).toMatchObject({ field: null, reload: false });
    expect(signRefusal(undefined, "We could not sign it. Try again.")).toEqual({ words: "We could not sign it. Try again.", field: null, reload: false });
  });

  // Task F1-11 part B (F1-11's review M2, WCAG 3.3.1): the page loads the added box by itself, so no word asks the applicant to open the page
  // again (that would lose the typed name and the ticks); a BOXES refusal says a box was added and to tick it. The box itself gets focus and
  // aria-invalid once the page has loaded it (the funding-apply e2e)
  test("M2: the box words never say to open the page again; BOXES says a box was added", () => {
    expect(LINK_COPY.signBoxes).toBe("Tick each box to sign and send.");
    expect(LINK_COPY.signBoxAdded).toBe("A box was added to this page. Read it and tick it, then sign.");
    expect(signRefusal("invalid", "x").words).toBe(LINK_COPY.signBoxes);
    for (const words of Object.values(LINK_COPY)) expect(words.toLowerCase(), words).not.toContain("open the page again");
    expect(claimProblems(LINK_COPY.signBoxes)).toEqual([]);
    expect(claimProblems(LINK_COPY.signBoxAdded)).toEqual([]);
  });

  // fix round 1 (EN771, B4): BOXES also answers a box the page cannot complete, or a ticked box that has gone, so the reload may add nothing.
  // Until it ends, and when it adds nothing, the words say the page changed and to read the boxes again, never that a box was added
  test("B4: 'a box was added' only when the reload added one; otherwise the page changed, read the boxes again", () => {
    expect(LINK_COPY.signBoxesChanged).toBe("This page changed. Read the boxes again and tick each one, then sign.");
    expect(boxesWords([])).toBe(LINK_COPY.signBoxesChanged);
    expect(boxesWords(["sign-box-9"])).toBe(LINK_COPY.signBoxAdded);
    expect(LINK_COPY.signBoxesChanged.toLowerCase()).not.toMatch(/added|open the page/);
    expect(claimProblems(LINK_COPY.signBoxesChanged)).toEqual([]);
  });
});
