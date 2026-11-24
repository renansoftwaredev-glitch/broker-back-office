import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
// the file view asks the server to draw the page again after each action (fix round 1, EN696 M1)
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { LinkPage } from "@/components/funding/link-page";
import { claimProblems } from "@/lib/funding/claims";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { type OfferFigures, offerView } from "@/lib/funding/offers";
import type { LinkAuthorization, LinkDocument } from "@/lib/vault/link";
import { textOf } from "../actions/fake-supabase";

// The client's document link page (Task F1-5a, funding spec §13.1, §13.2): the offers without a disclosure-first step (C416), the link
// with nothing asked (EN673 (6)), the closing line's count and the footer (the broker line, Email and text preferences, Close my file).

const NONE: OfferFigures = {
  amount_cents: null, net_disbursed_cents: null, total_repayment_cents: null, term_months: null, payment_cents: null, payment_frequency: null, fees_text: null,
  prepayment_text: null, personal_guarantee: null, collateral_text: null, holdback_text: null, rate_text: null, expires_on: null, payoff_cents: null,
  lender_fees_cents: null, payment_every: null,
};
const MCA: OfferFigures = { ...NONE, amount_cents: 5_000_000, net_disbursed_cents: 4_850_000, total_repayment_cents: 6_000_000, rate_text: "1.20 factor" };
const FOOTER = "Example Funding LLC · 1 Main St, Springfield · (555) 555-0100";
const doc = (requestId: number, status: LinkDocument["status"]): LinkDocument => ({ requestId, title: `Item ${requestId}`, status, reason: null, plainText: false });
type Props = Parameters<typeof LinkPage>[0];
const page = (props: Partial<Props>) =>
  renderToStaticMarkup(createElement(LinkPage, { documents: [], authorizations: [], offers: [], empty: false, footer: null, canClose: true, ...props }));
const article = (html: string, lender: string) => html.match(new RegExp(`<article[^>]*>(?:(?!</article>).)*${lender}(?:(?!</article>).)*</article>`, "s"))?.[0] ?? "";

// Task F1-11 part B (C477), fix round 1 (EN771, B6): each card shows its own fee line, joined by offer id; an expired offer only says so
test("C477: the fee line on its own card; an expired offer shows none", () => {
  const html = page({
    offers: [
      offerView({ ...MCA, id: 9, lender: "Example Capital", disclosure_document_id: null, client_choice: null, expired: false }),
      offerView({ ...MCA, id: 10, lender: "Sample Funding", disclosure_document_id: null, client_choice: null, expired: true }),
    ],
    fees: { 9: "Our fee, as you agreed on Oct 30, 2026: $1,500, billed after your funds arrive.", 10: "No fee from us on this offer: it is SBA financing." },
  });
  expect(textOf(article(html, "Example Capital"))).toContain("Our fee, as you agreed on Oct 30, 2026: $1,500, billed after your funds arrive.");
  const expired = textOf(article(html, "Sample Funding"));
  expect(expired).toContain(LINK_COPY.offerExpired);
  expect(expired).not.toContain("No fee from us");
});

// Task QF-6 fix round 1 (review M2, §13.5): a card whose lender the client has not agreed to share with is numbered by its place among the
// offers shown, and its buttons' hidden words repeat that title, so two such cards never read the same; a named card keeps the name
test("QF-6: an unnamed offer reads Offer {n} from a lender, on its heading and in its buttons' hidden words", () => {
  const html = page({
    offers: [
      offerView({ ...MCA, id: 9, lender: null, disclosure_document_id: 31, client_choice: null, expired: false }),
      offerView({ ...MCA, id: 10, lender: "Sample Funding", disclosure_document_id: null, client_choice: null, expired: false }),
      offerView({ ...MCA, id: 11, lender: null, disclosure_document_id: null, client_choice: null, expired: false }),
    ],
  });
  expect([...html.matchAll(/<h3[^>]*>([^<]*)<\/h3>/g)].map((m) => m[1])).toEqual(["Offer 1 from a lender", "Sample Funding", "Offer 3 from a lender"]);
  const first = article(html, "Offer 1 from a lender");
  // the disclosure's button is not on an unnamed card (EN804, the test below)
  for (const words of [LINK_COPY.chooseOffer, LINK_COPY.declineOffer]) expect(first, words).toContain(`${words}<span class="sr-only">: Offer 1 from a lender</span>`);
  expect(textOf(html)).not.toMatch(/A lender|Offer 2 from a lender/);
});

// Task QF-6 fix round 1 (ruling EN804, §13.5): a lender's attached disclosure waits for the client's consent: on a card with no lender name
// there is no way to it, only the words saying when it opens; the choice is there all the same (EN661). A named card keeps its button.
test("EN804: a card with no lender name shows no disclosure to view, only when it opens; the choice stays", () => {
  const html = page({
    offers: [
      offerView({ ...MCA, id: 9, lender: null, disclosure_document_id: 31, client_choice: null, expired: false }),
      offerView({ ...MCA, id: 10, lender: "Sample Funding", disclosure_document_id: 32, client_choice: null, expired: false }),
    ],
  });
  const unnamed = textOf(article(html, "Offer 1 from a lender"));
  expect(unnamed).not.toContain(LINK_COPY.openDisclosure);
  expect(unnamed).toContain("The lender's disclosure opens once you agree to share with this lender.");
  for (const words of [LINK_COPY.chooseOffer, LINK_COPY.declineOffer]) expect(unnamed, words).toContain(words);
  const named = textOf(article(html, "Sample Funding"));
  expect(named).toContain(LINK_COPY.openDisclosure);
  expect(named).not.toContain("opens once you agree");
});

describe("C416: an offer shows its figures and the choice at once; the disclosure is there to view, never first", () => {
  const html = page({
    offers: [
      offerView({ ...MCA, id: 9, lender: "Example Capital", disclosure_document_id: 31, client_choice: null, expired: false }),
      offerView({ ...MCA, id: 10, lender: "Sample Funding", disclosure_document_id: null, client_choice: null, expired: false }),
    ],
  });

  test("with a disclosure attached: the figures, the two choices and View the lender's disclosure", () => {
    const first = textOf(article(html, "Example Capital"));
    for (const words of ["$50,000.00", "1.20 factor", LINK_COPY.chooseOffer, LINK_COPY.declineOffer, LINK_COPY.openDisclosure]) expect(first, words).toContain(words);
    expect(LINK_COPY.openDisclosure).toBe("View the lender's disclosure");
    expect(first).not.toContain("Read this offer's disclosure before its figures");
    expect(article(html, "Example Capital")).toMatch(/<form[^>]*method="post"/);
  });

  test("with none attached: no disclosure to view", () => {
    const second = textOf(article(html, "Sample Funding"));
    expect(second).toContain(LINK_COPY.chooseOffer);
    expect(second).not.toContain(LINK_COPY.openDisclosure);
  });

  test("the disclosure-first words are gone", () => expect(Object.hasOwn(LINK_COPY, "choiceFirst")).toBe(false));
});

describe("a link with nothing asked (EN673 (6))", () => {
  test("says there is nothing to do, with no steps and no sections", () => {
    const html = page({ empty: true });
    expect(textOf(html)).toContain(LINK_COPY.nothingAsked);
    expect(html).not.toContain(`aria-label="${LINK_COPY.steps}"`);
    expect(html).not.toMatch(/<section/);
  });

  test("a link with something asked does not", () => expect(textOf(page({ documents: [doc(1, "needed")] }))).not.toContain(LINK_COPY.nothingAsked));
});

describe("the closing line's count (§13.2)", () => {
  test("counts the received and accepted documents, never which", () => {
    const text = textOf(page({ documents: [doc(1, "received"), doc(2, "accepted"), doc(3, "needed"), doc(4, "replace")] }));
    expect(text).toContain("We received 2 of your 4 documents; for your privacy they are not shown here again.");
  });

  test("no line before the first document arrives", () => expect(textOf(page({ documents: [doc(1, "needed")] }))).not.toContain("We received"));
});

describe("the footer (§13.2 item 5, §13.6)", () => {
  test("the broker footer line, Email and text preferences and Close my file", () => {
    const html = page({ footer: FOOTER });
    const text = textOf(html);
    expect(text).toContain(FOOTER);
    expect(html).toMatch(new RegExp(`<button[^>]*aria-expanded="false"[^>]*aria-controls="link-preferences"[^>]*>${LINK_COPY.preferences}</button>`));
    expect(html).toMatch(new RegExp(`<button[^>]*>${LINK_COPY.closeFile}</button>`));
    // Close my file asks first, in §13.6's words, in a modal dialog that is not open yet
    expect(html).toMatch(/<dialog[^>]*aria-labelledby="link-close-title"/);
    expect(html).not.toMatch(/<dialog[^>]*\sopen/);
    expect(text).toContain("Close your file? We stop all requests and reminders. You can apply again any time.");
  });

  test("the preferences form: each choice its own question, nothing chosen for the client, posted", () => {
    const html = page({});
    const form = html.match(/<form[^>]*id="link-preferences-form"[^>]*>[\s\S]*?<\/form>/)?.[0] ?? "";
    expect(form).toMatch(/method="post"/);
    expect((form.match(/<fieldset/g) ?? []).length).toBe(2);
    expect(textOf(form)).toContain(LINK_COPY.prefEmail);
    expect(textOf(form)).toContain(LINK_COPY.prefTexts);
    expect((form.match(/type="radio"/g) ?? []).length).toBe(4);
    expect(form).not.toMatch(/checked/);
  });

  // fix round 1 (EN682, I1): "Yes" to texts is a text opt-in, so it carries the rates and STOP words, tied to its question
  test("the texts question says message and data rates may apply and how to stop, tied to its question", () => {
    const form = page({}).match(/<form[^>]*id="link-preferences-form"[^>]*>[\s\S]*?<\/form>/)?.[0] ?? "";
    expect(LINK_COPY.prefTextsHint).toBe("Message and data rates may apply. Reply STOP to stop.");
    const texts = form.match(/<fieldset[^>]*>(?:(?!<\/fieldset>)[\s\S])*Texts about your file[\s\S]*?<\/fieldset>/)?.[0] ?? "";
    const hint = texts.match(new RegExp(`<p[^>]*id="([^"]+)"[^>]*>${LINK_COPY.prefTextsHint.replace(/\./g, "\\.")}</p>`));
    expect(hint, "the hint under the texts question").not.toBeNull();
    expect(texts.match(/<fieldset[^>]*aria-describedby="([^"]+)"/)?.[1]?.split(" ")).toContain(hint![1]);
    // the email question carries no texts words
    expect(form.replace(texts, "")).not.toContain(LINK_COPY.prefTextsHint);
  });

  // fix round 1 (EN682, M8): the panel opens directly under its toggle, above Close my file
  test("the preferences panel comes right after its toggle, before Close my file", () => {
    const html = page({});
    const toggle = html.indexOf(`>${LINK_COPY.preferences}</button>`);
    const panel = html.indexOf('id="link-preferences"');
    const close = html.indexOf(`>${LINK_COPY.closeFile}</button>`);
    expect(toggle).toBeGreaterThan(-1);
    expect(panel).toBeGreaterThan(toggle);
    expect(close).toBeGreaterThan(panel);
  });

  test("no deal on the link: no Close my file", () => {
    const html = page({ canClose: false });
    expect(html).not.toContain(LINK_COPY.closeFile);
    expect(html).toContain(LINK_COPY.preferences);
  });

  test("the page's words pass the claims check", () => expect(claimProblems(textOf(page({ footer: FOOTER, documents: [doc(1, "received")] })))).toEqual([]));
});

// ---------------------------------------------------------------- Task F1-5b: the file view (§13.2, §17.3) and the footer (C431, C430)

describe("the file view, once the page has a file to show", () => {
  const box = (requestId: number, done: boolean): LinkAuthorization => ({ requestId, kind: "data_sharing", title: `Box ${requestId}`, body: `Body ${requestId}`, scope: { details: [], figures: [] }, done });
  const file = (over: Partial<NonNullable<Props["file"]>> = {}): NonNullable<Props["file"]> => ({
    hero: createElement("p", null, "THE HERO"),
    signed: createElement("p", null, "WHAT YOU SIGNED"),
    first: "needed",
    lost: false,
    groups: [
      { title: LINK_COPY.neededOurs, requestIds: [1, 2] },
      { title: "Bayview Revenue Partners asked for these before it decides", requestIds: [3] },
    ],
    extras: { 1: { due: "Due Nov 7", helper: "A check from the business account, marked VOID." }, 2: { due: null, helper: null }, 3: { due: null, helper: null } },
    ...over,
  });
  const offers = [offerView({ ...MCA, id: 9, lender: "Example Capital", disclosure_document_id: null, client_choice: null, expired: false })];
  const documents = [doc(1, "needed"), doc(2, "received"), doc(3, "replace"), doc(4, "accepted")];
  const at = (html: string, words: string) => textOf(html).indexOf(words);

  test("top to bottom: the hero, the current phase's section first, What you signed, the closing line, the footer; no steps list", () => {
    const html = page({ file: file(), documents, offers });
    const order: [string, string][] = [["THE HERO", LINK_COPY.neededOurs], [LINK_COPY.neededOurs, LINK_COPY.offers], [LINK_COPY.offers, "WHAT YOU SIGNED"], ["WHAT YOU SIGNED", "We received 2 of your 4"], ["We received 2 of your 4", LINK_COPY.preferences]];
    for (const [a, b] of order)
      expect(at(html, a), `${a} before ${b}`).toBeLessThan(at(html, b));
    expect(at(html, "THE HERO")).toBeGreaterThan(-1);
    expect(html).not.toContain(`aria-label="${LINK_COPY.steps}"`);
  });

  // Task F1-8 (C470): one closing line, the statements first (§13.2's words), then the count; the statements alone before any file is in
  test("C470: the closing line says the months read and the day confirmed, then the count, in one line", () => {
    const read = "We read your bank statements for August to October; our team confirmed the figures on Nov 2.";
    expect(textOf(page({ file: file({ statements: read }), documents, offers }))).toContain(`${read} We received 2 of your 4 documents`);
    expect(page({ file: file({ statements: read }), documents, offers })).toMatch(/<p class="meta">We read your bank statements[^<]*We received 2 of your 4 documents[^<]*<\/p>/); // one line
    expect(textOf(page({ file: file({ statements: read }), documents: [doc(1, "needed")], offers }))).toContain(read);
    expect(textOf(page({ file: file({ statements: null }), documents, offers }))).not.toContain("We read your");
  });

  test("at Offers, Your offers comes first; each offer is a cheque with what reaches the bank and §13.2's sentence", () => {
    const html = page({ file: file({ first: "offers" }), documents, offers: [offerView({ ...MCA, id: 9, lender: "Example Capital", disclosure_document_id: null, client_choice: null, expired: false })] });
    expect(at(html, LINK_COPY.offers)).toBeLessThan(at(html, LINK_COPY.neededOurs));
    const cheque = textOf(article(html, "Example Capital"));
    expect(cheque).toContain(`${LINK_COPY.reachesBank} $48,500`); // Task F1-10: money in the page's one style, cents only when there are some
    expect(cheque).not.toContain("$48,500.00");
    expect(cheque).not.toContain(LINK_COPY.figureNetDisbursed); // the large number, not a line again
    expect(cheque).toContain(LINK_COPY.lenderAcceptance);
  });

  test("Still needed, titled by who asked: each item with its due date and helper line; accepted items are not asked again", () => {
    const html = page({ file: file(), documents });
    expect(html).toMatch(new RegExp(`<h2[^>]*>${LINK_COPY.neededOurs}</h2>`));
    expect(html).toMatch(/<h2[^>]*>Bayview Revenue Partners asked for these before it decides<\/h2>/);
    const first = textOf(html.match(/<li[^>]*>(?:(?!<\/li>)[\s\S])*Item 1[\s\S]*?<\/li>/)?.[0] ?? "");
    expect(first).toContain("Due Nov 7");
    expect(first).toContain("A check from the business account, marked VOID.");
    expect(first).toContain(`${LINK_COPY.uploadButton} Item 1`); // the button names its item
    expect(textOf(html)).not.toContain("Item 4");
  });

  test("a file received and not yet accepted reads We received it", () => {
    const second = textOf(page({ file: file(), documents }).match(/<li[^>]*>(?:(?!<\/li>)[\s\S])*Item 2[\s\S]*?<\/li>/)?.[0] ?? "");
    expect(second).toContain(LINK_COPY.receivedIt);
  });

  test("a permission still to agree to is asked with Still needed; one already given is only in What you signed", () => {
    const html = page({ file: file(), documents, authorizations: [box(21, false), box(22, true)] });
    expect(html).toMatch(/<article[^>]*aria-labelledby="authorization-21-title"/);
    expect(html).not.toMatch(/authorization-22-title/);
  });

  test("a lost file shows nothing to upload, agree to or choose", () => {
    const html = page({ file: file({ lost: true }), documents, offers, authorizations: [box(21, false)] });
    for (const words of [LINK_COPY.neededOurs, LINK_COPY.offers, LINK_COPY.authorizations, LINK_COPY.uploadButton]) expect(textOf(html)).not.toContain(words);
    expect(textOf(html)).toContain("WHAT YOU SIGNED");
  });
});

describe("the footer's privacy link and preferences (§13.2 item 5, C430, C431)", () => {
  const form = (html: string) => html.match(/<form[^>]*id="link-preferences-form"[^>]*>[\s\S]*?<\/form>/)?.[0] ?? "";

  test("the privacy policy link, when the broker profile has one", () => {
    expect(page({ privacyUrl: "https://example.com/privacy" })).toMatch(new RegExp(`<a[^>]*href="https://example.com/privacy"[^>]*>${LINK_COPY.privacy}</a>`));
    expect(textOf(page({ privacyUrl: null }))).not.toContain(LINK_COPY.privacy);
  });

  test("not a funding link: no funding question and no preferences at all", () => {
    const html = page({ preferences: false });
    expect(html).not.toContain(LINK_COPY.preferences);
    expect(html).not.toContain(LINK_COPY.prefEmail);
  });

  test("what is on record is the starting answer: granted is yes, revoked is no, nothing on record is unchosen", () => {
    const checked = (html: string, name: string) =>
      (form(html).match(new RegExp(`<input[^>]*name="${name}"[^>]*>`, "g")) ?? []).find((tag) => tag.includes('checked=""'))?.match(/value="(yes|no)"/)?.[1] ?? null;
    const html = page({ preferences: { emailMarketing: "revoked", texts: "granted" } });
    expect(checked(html, "email-marketing")).toBe("no");
    expect(checked(html, "texts")).toBe("yes");
    const none = page({ preferences: { emailMarketing: null, texts: "revoked" } });
    expect(checked(none, "email-marketing")).toBeNull();
    expect(checked(none, "texts")).toBe("no");
  });
});

// Task F1-4 (C419, EN673 (4)): while boxes from step 1 are held, the preferences show them ticked, as asked for on step 1 and not yet
// confirmed, and the client can untick them through the same save, so a save never hides them
describe("the boxes held from step 1, on the preferences", () => {
  const form = (html: string) => html.match(/<form[^>]*id="link-preferences-form"[^>]*>[\s\S]*?<\/form>/)?.[0] ?? "";
  const held = [
    { key: "marketing" as const, words: "Send me other funding options by email or phone. Not required to apply.", since: "2026-11-08T10:00:00Z", channels: ["email" as const, "voice" as const] },
    { key: "texts" as const, words: "Text me status updates about this application. Message and data rates may apply. Reply STOP to stop. Not required to apply.", since: "2026-11-08T10:00:00Z", channels: ["sms" as const] },
  ];

  test("each held box is a ticked box in its own words, in place of its yes-or-no question", () => {
    const html = form(page({ preferences: { emailMarketing: null, texts: null }, held }));
    const boxes = html.match(/<fieldset(?:(?!<\/fieldset>)[\s\S])*You ticked these when you started(?:(?!<\/fieldset>)[\s\S])*<\/fieldset>/)?.[0] ?? "";
    for (const box of held) expect(textOf(boxes)).toContain(box.words);
    expect(boxes.match(/<input[^>]*type="checkbox"[^>]*checked/g)).toHaveLength(2);
    expect(html).not.toContain('name="email-marketing"');
    expect(html).not.toContain('name="texts"');
  });

  test("a question with no held box keeps its yes or no", () => {
    const html = form(page({ preferences: { emailMarketing: null, texts: "granted" }, held: held.slice(0, 1) }));
    expect(html).not.toContain('name="email-marketing"');
    expect(html).toContain('name="texts"');
    expect(page({ preferences: { emailMarketing: null, texts: null }, held: [] })).not.toContain("You ticked these when you started");
  });

  // fix round 1 (EN707, review M3): the panel's words say what its save does while boxes are held
  test("M3: with every question a held box, no 'Choose yes or no for each'; the held boxes say a save writes them", () => {
    const all = form(page({ preferences: { emailMarketing: null, texts: null }, held }));
    expect(textOf(all)).not.toContain(LINK_COPY.preferencesLead);
    expect(textOf(all)).toContain("Untick any you do not want, then save.");
    expect(textOf(all)).not.toContain("the rest start when you continue");
    expect(textOf(form(page({ preferences: { emailMarketing: null, texts: null }, held: held.slice(0, 1) })))).toContain(LINK_COPY.preferencesLead);
  });
});
