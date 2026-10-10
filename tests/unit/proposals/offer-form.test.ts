import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

// The form only renders here: no router and no server action are needed.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/actions/offer", () => ({ saveAgencyOffer: vi.fn() }));

import { lineCheck, OfferForm } from "@/components/offer-form";
import { OFFER_HELP, toOfferForm, type OfferFormValues } from "@/lib/proposals/offer";
import { offer } from "../../fixtures/proposal";

type FormPlan = OfferFormValues["plans"]["starter"];
const line = (monthly: string) => ({ module: "crm", title: "A line", what: "What", why: "Why", monthly });
const plan = (monthly: string, ...prices: string[]): FormPlan => ({ name: "Growth", monthly, setup: "", usage: "", term: "", groups: [{ title: "Group", lines: prices.map(line) }], includes: [], ai_tier: "" });
const render = (values: OfferFormValues, readOnly = false) => renderToStaticMarkup(createElement(OfferForm, { agencyId: 1, values, readOnly, today: "2026-10-09" }));
// One plan's option card in the preview, from its heading to the end of the card.
const card = (html: string, heading: string) => html.slice(html.indexOf(`<h3 class="pv-planH">${heading}</h3>`) - 40).split("</ul></div>")[0]!;

test("the running check says, in words, how the lines compare with the monthly fee", () => {
  expect(lineCheck(plan("1497", "1000"))).toBe("Lines add up to $1,000.00 of $1,497.00 a month. $497.00 still to place.");
  expect(lineCheck(plan("1497", "1000", "497"))).toBe("Lines add up to $1,497.00 of $1,497.00 a month. They match.");
  expect(lineCheck(plan("1497", "1500"))).toBe("Lines add up to $1,500.00 of $1,497.00 a month. $3.00 over the fee.");
  expect(lineCheck(plan("", ""))).toBe("Lines add up to $0.00. No monthly fee yet.");
  expect(lineCheck(plan("", "5"))).toBe("Lines add up to $5.00, but the monthly fee is blank.");
  expect(lineCheck(plan("abc", "5"))).toBe("Lines add up to $5.00 a month."); // the fee field shows its own error on save
});

// The headings of the previews that carry the Recommended badge.
const badged = (html: string) => [...html.matchAll(/<div class="pv-plan pv-rec"><h3 class="pv-planH">([^<]*)<\/h3><p class="pv-badge">Recommended<\/p>/g)].map((m) => m[1]);
// The plan keys whose "Recommend this plan on proposals" box is ticked.
const ticked = (html: string) =>
  [...html.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].filter(([input]) => input.includes('checked=""')).map(([input]) => /id="plans\.(\w+)\.recommended"/.exec(input)?.[1]);

test("each plan has a preview built with the proposal's own option card", () => {
  const values = toOfferForm(offer);
  const html = render(values);
  expect(html).toContain("Preview: Starter on a proposal");
  expect(html).toContain("As Option B, for one location, as if sent today (the date in UTC).");
  expect(html).toContain("As Option A, for one location, as if sent today (the date in UTC).");
  const growth = card(html, "Option A: Growth");
  expect(growth).toMatch(/^.*<div class="pv-plan[^"]*"><h3 class="pv-planH">Option A: Growth<\/h3>/);
  for (const text of ["$1,497.00", "Live within 7 days of signing (by Oct 16, 2026 if signed on Oct 9, 2026)", "Price valid if signing by Nov 8, 2026", "Every lead in one place", "Setup per location: $2,500.00", "Annual prepay per location: $14,969.40 (16.67% off 12 months)"])
    expect(growth, text).toContain(text);
  expect(growth).not.toContain("Estimate follow-up"); // a line on a planned module is hidden, as on a sent proposal
});

test("the previews badge what a proposal would (PG20): with no mark each Option A plan, else only the marked plan", () => {
  const values = toOfferForm(offer);
  const none = render(values);
  expect(badged(none)).toEqual(["Option A: Growth", "Option A: Complete"]); // either can be Option A, and with no mark Option A has the badge
  expect(ticked(none)).toEqual([]);
  for (const [key, heading] of [["starter", "Option B: Starter"], ["growth", "Option A: Growth"], ["complete", "Option A: Complete"]] as const) {
    const html = render({ ...values, recommended: key });
    expect(badged(html), key).toEqual([heading]);
    expect(ticked(html), key).toEqual([key]);
  }
  const html = render({ ...values, recommended: "complete" });
  expect(card(html, "Option A: Growth")).toContain('<div class="pv-plan"><h3'); // a proposal with Growth as Option A shows no badge
  expect(html).not.toContain("Recommend no plan"); // unticking the box clears the mark
  expect(html).not.toContain('type="radio"');
  expect(html).toContain(`Recommended badge: ${OFFER_HELP.recommended}`);
});

test("the line check is shown at once and spoken from one polite live copy", () => {
  const html = render(toOfferForm(offer));
  const check = "Lines add up to $1,497.00 of $1,497.00 a month. They match.";
  expect(html).toContain(`<p aria-hidden="true" class="text-sm font-medium tabular-nums">${check}</p>`);
  expect(html).toContain(`<p aria-live="polite" class="sr-only">${check}</p>`);
});

test("an admin's read-only view keeps the previews, with every control disabled and no way to change the mark", () => {
  const html = render({ ...toOfferForm(offer), recommended: "starter" }, true);
  expect(html).toContain("Only an owner can change plans and prices.");
  expect(html).toMatch(/<fieldset disabled=""/);
  expect(badged(html)).toEqual(["Option B: Starter"]);
  expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*id="plans\.starter\.recommended"|<input[^>]*id="plans\.starter\.recommended"[^>]*type="checkbox"/);
  expect(html).not.toContain("Save plans and prices");
});

test("every section of the page has its how-to line", () => {
  const html = render(toOfferForm(offer));
  const escaped = (text: string) => text.replaceAll('"', "&quot;").replaceAll("'", "&#x27;");
  for (const text of [OFFER_HELP.starter, OFFER_HELP.optionA, OFFER_HELP.annual, OFFER_HELP.guarantee, OFFER_HELP.terms, OFFER_HELP.proof, OFFER_HELP.faq, `Line groups: ${OFFER_HELP.lines}`])
    expect(html, text).toContain(escaped(text));
});
