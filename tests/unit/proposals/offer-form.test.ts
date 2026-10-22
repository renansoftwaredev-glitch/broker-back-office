import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

// The form only renders here: no router and no server action are needed.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/actions/offer", () => ({ saveAgencyOffer: vi.fn() }));

import { lineCheck, OfferForm } from "@/components/offer-form";
import { DEFAULT_OFFER, OFFER_HELP, toOfferForm, type OfferFormValues } from "@/lib/proposals/offer";
import { claimProblems } from "@/lib/funding/claims";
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
// The plan keys whose "Recommend this plan on proposals" box is ticked (the module boxes are other checkboxes).
const ticked = (html: string) =>
  [...html.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].filter(([input]) => input.includes('checked=""')).flatMap(([input]) => /id="plans\.(\w+)\.recommended"/.exec(input)?.[1] ?? []);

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
  for (const text of [OFFER_HELP.starter, OFFER_HELP.optionA, OFFER_HELP.annual, OFFER_HELP.guarantee, OFFER_HELP.terms, OFFER_HELP.proof, OFFER_HELP.faq, OFFER_HELP.includes, OFFER_HELP.aiTier, OFFER_HELP.addonPrices, OFFER_HELP.aiAddon, OFFER_HELP.services, `Line groups: ${OFFER_HELP.lines}`])
    expect(html, text).toContain(escaped(text));
});

// ---- Task 5: what each plan includes, the AI tier, add-on prices, the AI add-on and the services
const unescape = (html: string) => html.replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&#x27;", "'");
// One input's tag, found by its id.
const input = (html: string, id: string) => new RegExp(`<input[^>]*id="${id.replaceAll(".", "\\.")}"[^>]*>`).exec(html)?.[0];
// The text of the label around the input with this id.
const labelOf = (html: string, id: string) => new RegExp(`<label[^>]*>(?:(?!</label>).)*?id="${id.replaceAll(".", "\\.")}"[^>]*>([^<]*)</label>`).exec(html)?.[1];

test("core modules show Always included with no checkbox", () => {
  const html = render(toOfferForm(offer));
  for (const plan of ["starter", "growth", "complete"]) {
    expect(html).toContain("CRM and pipelines: Always included");
    expect(html).toContain("Workflows and automations: Always included");
    expect(html).toContain("Conversations inbox and texting: Always included"); // Ruling EN260
    expect(html).toContain("Calendar and booking: Always included"); // Ruling EN368
    for (const core of ["crm", "automations", "inbox", "calendar"]) expect(input(html, `plans.${plan}.includes.${core}`), `${plan} ${core}`).toBeUndefined();
  }
  expect(html.match(/: Always included/g)).toHaveLength(12); // four core modules on each of three plans, and none on an AI tier
});

test("a planned module's checkbox says Coming soon", () => {
  const html = render(toOfferForm(offer));
  expect(labelOf(html, "plans.starter.includes.communities")).toBe("Communities (Coming soon)");
  expect(labelOf(html, "ai.growth.includes.ai_agents")).toBe("AI receptionist (Coming soon)");
  // A live module has no such mark, and the Add-ons card marks its planned rows the same way.
  expect(labelOf(html, "plans.starter.includes.lender_hub")).toBe("Lender matching, submissions and commissions");
  expect(html).toContain("<legend");
  expect(unescape(html)).toContain("Communities (Coming soon)</legend>");
  expect(unescape(html)).toContain("Lender matching, submissions and commissions</legend>");
});

test("the plan's includes are ticked from the saved values, with the AI tier select beside them", () => {
  const values = toOfferForm(offer);
  values.plans.growth.includes = ["billing", "lender_hub"];
  values.plans.growth.ai_tier = "unlimited";
  const html = render(values);
  const ticked = (plan: string) => ["ai_agents", "campaigns", "attribution", "website_forms", "billing", "integrations", "courses", "communities", "affiliates", "online_store", "gift_cards", "lender_hub", "white_label"]
    .filter((key) => input(html, `plans.${plan}.includes.${key}`)?.includes('checked=""'));
  expect(ticked("growth")).toEqual(["billing", "lender_hub"]);
  expect(html).toContain("What this plan includes");
  expect(html).toContain("AI tier included");
  const select = /<select[^>]*id="plans\.growth\.ai_tier"[^>]*>(.*?)<\/select>/.exec(html)?.[1];
  expect(select).toBe('<option value="">None</option><option value="growth">AI Plus</option><option value="unlimited" selected="">AI Pro</option>');
});

test("the Add-ons, AI add-on and Services cards hold every price, name, cap and inclusion, with their help", () => {
  const html = render(toOfferForm(DEFAULT_OFFER));
  for (const [id, value] of [
    ["addon_prices.ai_agents.monthly", ""], ["addon_prices.ai_agents.setup", "497.00"], ["addon_prices.white_label.monthly", "49.00"], ["addon_prices.white_label.setup", "297.00"],
    ["addon_prices.lender_hub.monthly", ""], ["addon_prices.communities.setup", ""], // a module with no seeded price shows blank fields
    ["ai.growth.name", "AI Plus"], ["ai.growth.monthly", "50.00"], ["ai.growth.caps.ai_messages", "1500"], ["ai.growth.caps.ai_voice_minutes", "300"],
    ["ai.unlimited.name", "AI Pro"], ["ai.unlimited.monthly", "97.00"], ["ai.unlimited.caps.ai_messages", "5000"], ["ai.unlimited.caps.ai_voice_minutes", "1500"],
    ["service_prices.connection.monthly", "97.00"], ["service_prices.connection.setup", "497.00"], ["service_prices.gated_connection.monthly", "197.00"], ["service_prices.gated_connection.setup", ""],
    ["service_prices.content_service.monthly", "497.00"], ["service_prices.content_service.setup", "197.00"],
  ] as const) expect(input(html, id), id).toContain(`value="${value}"`);
  // Core modules have no price row.
  expect(input(html, "addon_prices.crm.monthly")).toBeUndefined();
  expect(input(html, "addon_prices.automations.setup")).toBeUndefined();
  // The cap fields are labelled with the metric's agency label, the monthly price as the brief words it.
  expect(html).toContain("AI messages and drafts");
  expect(html).toContain("AI receptionist minutes");
  expect(html).toContain("Monthly, per location");
  expect(html).toContain("Display name");
  for (const label of ["Outside software connection, each system", "Connection to a gated system", "Content done for you"]) expect(html).toContain(label);
  // Each AI tier lists a checkbox per non-core module, ticked from what it includes.
  expect(input(html, "ai.growth.includes.ai_agents")).toContain('checked=""');
  expect(input(html, "ai.growth.includes.communities")).not.toContain('checked=""');
  expect(input(html, "ai.growth.includes.crm")).toBeUndefined();
  // Task 98-4a: each opens under its own row, which shows the name; the legend still names the group for a screen reader
  for (const legend of ["Add-ons", "AI add-on", "Services"]) expect(html).toContain(`<legend class="sr-only">${legend}</legend>`);
});

test("a cap saved as no cap shows blank, and an admin sees every new control disabled", () => {
  const values = toOfferForm(offer);
  values.ai.unlimited.caps.ai_messages = "";
  const html = render(values, true);
  expect(input(html, "ai.unlimited.caps.ai_messages")).toContain('value=""');
  // The whole form is one disabled fieldset, and every new control sits inside it.
  const start = html.indexOf('<fieldset disabled=""');
  const end = html.lastIndexOf("</fieldset>");
  expect(start).toBeGreaterThan(-1);
  for (const id of ["plans.starter.includes.communities", "plans.starter.ai_tier", "addon_prices.communities.monthly", "ai.growth.caps.ai_messages", "service_prices.connection.setup"]) {
    const at = html.indexOf(`id="${id}"`);
    expect(at, id).toBeGreaterThan(start);
    expect(at, id).toBeLessThan(end);
  }
  expect(html).not.toContain("Save plans and prices");
});

test("with nothing saved, the page shows the approved launch prices", () => {
  const html = render(toOfferForm(DEFAULT_OFFER));
  for (const [id, value] of [["plans.starter.monthly", "497.00"], ["plans.growth.monthly", "997.00"], ["plans.complete.monthly", "2297.00"], ["ai.growth.monthly", "50.00"], ["ai.unlimited.monthly", "97.00"]] as const)
    expect(input(html, id), id).toContain(`value="${value}"`);
  // The previews show the same prices as a prospect would read them.
  for (const text of ["$497.00", "$997.00", "$2,297.00"]) expect(html, text).toContain(text);
  expect(html).toContain('<option value="growth" selected="">AI Plus</option>'); // Starter comes with AI Plus
});

test("a module an AI tier includes says so on its monthly add-on price, and the field stays editable", () => {
  const values = toOfferForm(DEFAULT_OFFER);
  const hint = "Comes with an AI tier. Only a setup fee can be set; clear this price.";
  const html = render(values);
  expect(html).toContain(`<p id="addon_prices.ai_agents.monthly-hint" class="text-sm text-muted-foreground">${hint}</p>`);
  expect(html).not.toContain('id="addon_prices.communities.monthly-hint"');
  expect(html).not.toContain('id="addon_prices.ai_agents.setup-hint"'); // only the monthly price carries it
  expect(input(html, "addon_prices.ai_agents.monthly")).not.toContain('disabled=""'); // an old price can still be cleared
  // Ticking a module into a tier gives it the hint too.
  values.ai.unlimited.includes = ["ai_agents", "communities"];
  expect(render(values)).toContain(`id="addon_prices.communities.monthly-hint"`);
});

// ---- Task 98-4a: a summary per plan and a row per other part, each opening its editor, one at a time
test("every plan and every other part starts closed: its editor is in the page but hidden, and its Edit button says which", () => {
  const html = render(toOfferForm(offer));
  for (const section of ["starter", "growth", "complete", "addons", "ai", "services", "annual", "guarantee", "terms", "proof", "faq"]) {
    expect(html, section).toMatch(new RegExp(`<div id="offer-${section}" hidden=""`));
    expect(html, section).toMatch(new RegExp(`aria-expanded="false" aria-controls="offer-${section}"`));
  }
  for (const name of ["Starter", "Growth", "Complete", "Add-ons", "AI add-on", "Services", "Annual prepay", "Guarantee", "Terms", "Proof", "Approved answers"])
    expect(html, name).toContain(`Edit<span class="sr-only"> ${name}</span>`);
  // an admin reads: View, not Edit, and the Save bar is not there
  const read = render(toOfferForm(offer), true);
  expect(read).toContain(`View<span class="sr-only"> Growth</span>`);
  expect(read).not.toContain("Edit<span");
});

test("a plan's summary says its price, setup, option, modules and line check; the rows say each part in one line", () => {
  const values = { ...toOfferForm(offer), recommended: "growth" as const };
  const html = unescape(render(values));
  const summary = (key: string) => html.slice(html.indexOf(`id="offer-${key}-name"`), html.indexOf(`aria-controls="offer-${key}"`));
  expect(summary("growth")).toContain("Recommended on proposals");
  expect(summary("starter")).not.toContain("Recommended on proposals");
  expect(summary("growth")).toContain(">$1,497<"); // whole dollars on a summary (fix round 1, M4)
  expect(summary("growth")).toContain("$2,500 setup per location");
  expect(summary("growth")).toContain("a month per location");
  expect(summary("growth")).toContain("Option A when you pick it");
  expect(summary("starter")).toContain("Option B on every proposal");
  expect(summary("growth")).toContain("Lines match the monthly fee"); // the short line once they match (fix round 1, M4)
  expect(summary("growth")).not.toContain("They match.");
  const short = { ...values, plans: { ...values.plans, growth: { ...values.plans.growth, monthly: "1500" } } };
  expect(unescape(render(short))).toContain("$3.00 still to place."); // a mismatch keeps the full sentence, in amber
  expect(html).toContain("16.67% off 12 months of the monthly fee");
  expect(html).toContain("Pilot 14 days · onboarding 7 days · prices valid 30 days");
  for (const words of ["Recommended on proposals", "Check this", "Unsaved changes", "% off 12 months of the monthly fee", "No demo workspace link yet", "No questions yet", "Option B on every proposal", "Option A when you pick it", "a month per location", "Blank lines and groups are left out when you save.", "Lines match the monthly fee"])
    expect(claimProblems(words), words).toEqual([]);
});
