import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { PROPOSAL_PRINT_CSS, ProposalView, recommendedOption } from "@/components/proposal-view";
import { buildProposal, NO_SOFTWARE, NO_TIME, PLANNED_HEADING, PROOF_TITLE, SECTION_TITLES, type BuildInput, type ProposalContent } from "@/lib/proposals/build";
import { CATALOG } from "@/lib/proposals/catalog";
import type { DraftTool } from "@/lib/proposals/draft";
import { MODULES } from "@/lib/proposals/modules";
import { draft, live, offer, own, roiPack } from "../../fixtures/proposal";

const input = (over: Partial<BuildInput> = {}): BuildInput =>
  ({ number: 12, draft, pack: roiPack("hvac"), offer, agencyName: "Trifecta", catalog: CATALOG, modules: live("crm", "ai_agents"), today: "2026-10-09", ...over });
const contentOf = (over: Partial<BuildInput> = {}): ProposalContent => buildProposal(input(over)).content!;
const render = (content: ProposalContent) => renderToStaticMarkup(createElement(ProposalView, { content, validUntil: "2026-11-08" }));
const text = (markup: string) => markup.replace(/<[^>]+>/g, "");
// Each h2 as it reads ("01 What you need and why"), and the section titles without their numbers.
const numbered = (markup: string) => [...markup.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => text(m[1]!));
const h2s = (markup: string) => numbered(markup).map((t) => t.replace(/^\d\d /, ""));
const between = (markup: string, from: string, to: string) => markup.slice(markup.indexOf(from), markup.indexOf(to, markup.indexOf(from)));
const count = (markup: string, text: string) => markup.split(text).length - 1;
const escaped = (text: string) => text.replaceAll("'", "&#x27;"); // as React writes it

const content = contentOf();
const html = render(content);
const titles = Object.values(SECTION_TITLES) as string[];
const IDS = ["needs", "money", "software", "time", "options", "guarantee", "next-steps", "sources"];

test("one h1 (the cover title), At a glance, the sections numbered 01 to 08 in order with money as 02, then the print-only Accept", () => {
  expect(html.match(/<h1/g)).toHaveLength(1);
  expect(between(html, "<header", "</header>")).toContain(">Proposal for Hartley HVAC</h1>"); // inside the cover
  expect(numbered(html)).toEqual(["At a glance", "01 What you need and why", "02 Money you could recover (estimate)", "03 Software you can stop paying for", "04 Time given back", "05 Your options", "06 Guarantee", "07 Next steps", "08 Sources", "Accept"]);
  for (const id of ["glance", ...IDS, "accept"]) expect(html).toMatch(new RegExp(`<h2 id="${id}"`));
  expect(html).toContain("The figures in section 2 are estimates"); // What we do not promise cites the money section, which is 02
});

test("numbering follows the sections shown: proof adds one, a breakdown has no options or guarantee", () => {
  const proof = render(contentOf({ offer: { ...offer, terms: { ...offer.terms, demo_url: "https://demo.example.com" } } }));
  expect(numbered(proof).slice(5, 8)).toEqual(["05 See it working", "06 Your options", "07 Guarantee"]);
  expect(proof).toContain("Prices are those in section 6, valid if signing by Nov 8, 2026."); // the Accept page follows the options' number
  const breakdown = render(contentOf({ draft: { ...draft, include_options: false } }));
  expect(numbered(breakdown)).toEqual(["At a glance", "01 What you need and why", "02 Money you could recover (estimate)", "03 Software you can stop paying for", "04 Time given back", "05 Next steps", "06 Sources"]);
});

test("embedded: every id, in-page link and label reference carries the prefix, the title is an h2 and the sections are h3s", () => {
  const markup = renderToStaticMarkup(createElement(ProposalView, { content, validUntil: "2026-11-08", embedded: "v2-" }));
  expect(markup).not.toMatch(/<h1/);
  expect(markup.match(/<h2/g)).toHaveLength(1);
  expect(markup).toContain(">Proposal for Hartley HVAC</h2>");
  expect([...markup.matchAll(/<h3 id="([^"]*)"[^>]*>([\s\S]*?)<\/h3>/g)].map((m) => [m[1], text(m[2]!).replace(/^\d\d /, "")])).toEqual(
    [["v2-glance", "At a glance"], ...IDS.map((id, i) => [`v2-${id}`, titles[i]]), ["v2-accept", "Accept"]],
  );
  expect(markup).toContain(`class="pv-cover pv-compact"`); // the cover is a compact header inside the editor
  expect(markup).toMatch(/<h4[^>]*>Option A: Growth<\/h4>/); // and every heading below a section one level lower too
  const refs = [...markup.matchAll(/ (?:id|aria-labelledby)="([^"]*)"|href="#([^"]*)"/g)].map((m) => m[1] ?? m[2]);
  expect(refs.length).toBeGreaterThan(20);
  for (const ref of refs) expect(ref).toMatch(/^v2-/);
  for (const ref of ["v2-source-1", "v2-cite-1", "v2-money", "v2-ask"]) expect(refs).toContain(ref);
  expect(html).toContain('href="#source-1"'); // the public page keeps its own anchors
});

test("embedded under a page's own h2 (a sent version under Sent versions), the title is an h3 and every heading below follows", () => {
  const planned = contentOf({ modules: live("crm") }); // a planned heading under a section, and an estimate under it
  const markup = renderToStaticMarkup(createElement(ProposalView, { content: planned, validUntil: "2026-11-08", embedded: "v1-", titleLevel: 3 }));
  expect(markup).not.toMatch(/<h[12][\s>]/);
  expect(markup.match(/<h3/g)).toHaveLength(1);
  expect(markup).toContain(">Proposal for Hartley HVAC</h3>");
  expect([...markup.matchAll(/<h4 id="([^"]*)"/g)].map((m) => m[1])).toEqual(["glance", ...IDS, "accept"].map((id) => `v1-${id}`));
  expect(markup).toMatch(/<h5[^>]*>Option A: Growth<\/h5>/);
  expect(markup).toContain(`>${PLANNED_HEADING}</h5>`);
  expect(markup).toMatch(/<h6[^>]*>Calls nobody answers \(mid-job, nights, summer\)<\/h6>/);
});

test("the cover: the white logo, the brass rule, the lead line from the headline with its own label, and who, when and which proposal", () => {
  const cover = between(html, "<header", "</header>");
  for (const t of ['alt="Trifecta"', "logo-stacked-white.png", `<hr class="pv-rule"/>`]) expect(cover, t).toContain(t);
  expect(text(cover)).toContain("Up to $7,100 a month at stake (estimate)");
  expect(cover).toMatch(/<span[^>]*>Assumption<\/span>\. Section 2 monthly total, rounded down to \$100<\/p>/); // the headline's own label and formula
  for (const [term, value] of [["Prepared for", "Pat Hartley, Hartley HVAC"], ["Prepared by", "Trifecta"], ["Date", "Oct 9, 2026"], ["Prices valid until", "Nov 8, 2026"], ["Locations", "1"], ["Proposal", "#12"]])
    expect(cover).toContain(`<dt>${term}</dt><dd>${value}</dd>`);
  const noPerson = render(contentOf({ draft: { ...draft, prepared_for: { person: "", business: "Hartley HVAC" } } }));
  expect(noPerson).toContain("<dt>Prepared for</dt><dd>Hartley HVAC</dd>");
});

test("the lead line is the larger case as the headline holds it, and is left out when no money is counted", () => {
  const flipped = structuredClone(content);
  flipped.headline.money = { conservative: flipped.headline.money!.base, base: flipped.headline.money!.conservative };
  expect(text(between(render(flipped), "<header", "</header>"))).toContain("Up to $7,100 a month at stake (estimate)");
  expect(render(contentOf({ modules: MODULES }))).not.toContain("a month</strong> at stake"); // nothing live: the headline counts nothing
  const zero = structuredClone(content);
  zero.headline.money = { conservative: { ...zero.headline.money!.conservative, value: 0 }, base: { ...zero.headline.money!.base, value: 0 } };
  expect(render(zero)).not.toContain("a month</strong> at stake");
});

test("at a glance: the three headline figures with their labels in words, range bars from Conservative to Base, the why line and the key", () => {
  const glance = between(html, 'id="glance"', 'id="needs"');
  for (const [href, name] of [["#money", "Money at stake a month"], ["#time", "Hours given back a month"], ["#software", "Software you stop paying for"]])
    expect(glance).toMatch(new RegExp(`<a href="${href}"[^>]*>${name}</a>`));
  expect(text(glance)).toContain("$1,400 to $7,100(estimate) Assumption");
  expect(text(glance)).toContain("20 h to 40 h(estimate) Assumption");
  // Each bar is decoration only; its ends are named in words with their figures. Base sits at 88%, conservative in proportion.
  expect(glance.match(/<div class="[^"]*" aria-hidden="true"><span class="[^"]*"><\/span><\/div>/g)).toHaveLength(2);
  expect(glance).toContain('style="--lo:17.35%"'); // $1,400 ÷ $7,100 × 88%
  expect(glance).toContain('style="--lo:44%"'); // 20 h ÷ 40 h × 88%
  for (const t of ["Conservative <b>$1,400</b>", "Base <b>$7,100</b>", "Conservative <b>20 h</b>", "Base <b>40 h</b>"]) expect(glance, t).toContain(t);
  expect(glance).toContain("Section 2 monthly total, rounded down to $100");
  expect(text(glance)).toContain("Not counted yet" + NO_SOFTWARE); // no software listed
  // The why: the first verified, cited need on a live module, word for word, then what covers it. Since EN405 the calls need's evidence is
  // ours, so the first cited need is the replacement estimates' (campaigns): no why line until campaigns is live.
  expect(glance).not.toContain("Covered by");
  expect(between(render(contentOf({ modules: live("crm", "ai_agents", "campaigns") })), 'id="glance"', 'id="needs"'))
    .toMatch(/>A replacement averages about \$7,500 <a href="#source-1" id="cite-1"[^>]*>Source 1<\/a>\. Covered by campaigns, live today\.<\/p>/);
  for (const t of ["How to read the numbers", "a number you gave us.", "a published figure, listed under Sources.", "a number we chose; replace it with yours.", "arithmetic on the numbers shown, with its formula."])
    expect(glance, t).toContain(t);
  // No bar when both cases agree; no why line when no need with a cited why is live.
  const same = structuredClone(content);
  same.headline.money = { conservative: same.headline.money!.base, base: same.headline.money!.base };
  expect(between(render(same), 'id="glance"', 'id="needs"').match(/aria-hidden="true"><span/g)).toHaveLength(1);
  expect(between(render(contentOf({ modules: live("crm") })), 'id="glance"', 'id="needs"')).not.toContain("Covered by");
  // The why is always the first cited need, so its source is the first in reading order: when that need's module is not live (campaigns),
  // there is no why line, even though an earlier need (the calls, uncited) is on a live module.
  expect(between(html, 'id="glance"', 'id="needs"')).not.toMatch(/Covered by|id="cite-/);
  expect(between(html, 'id="needs"', 'id="money"')).toMatch(/<a href="#source-1" id="cite-1"/);
});

test("the software headline: $0 because every listed tool stays reads Nothing to stop paying for; $0 while a replacement is planned reads Not counted yet", () => {
  const typed = (name: string, modules: DraftTool["modules"]): DraftTool => ({ catalog_id: null, name, plan: "", quantity: 1, monthly: "40", modules });
  const headline = (markup: string) => markup.slice(markup.indexOf("Software you stop paying for</a>"), markup.indexOf("</li>", markup.indexOf("Software you stop paying for</a>")));
  const stays = render(contentOf({ draft: { ...draft, tools: [typed("Paper", []), { ...typed("CallRail", []), catalog_id: "callrail-lead-tracking" }] } }));
  expect(headline(stays)).toContain("Nothing to stop paying for");
  expect(headline(stays)).not.toContain("Not counted yet");
  const planned = render(contentOf({ draft: { ...draft, tools: [typed("Paper", []), typed("Booking", ["calendar"])] } }));
  expect(headline(planned)).toContain("Not counted yet");
  expect(headline(render(contentOf({ draft: { ...draft, tools: [typed("Old CRM", ["crm"])] } })))).toMatch(/\$40<\/span>/);
});

test("a breakdown has no options, guarantee, price, badge or Accept page", () => {
  const breakdown = render(contentOf({ draft: { ...draft, include_options: false } }));
  expect(h2s(breakdown)).toEqual(["At a glance", ...titles.filter((t) => t !== SECTION_TITLES.options && t !== SECTION_TITLES.guarantee)]);
  expect(breakdown).toContain(">Business breakdown for Hartley HVAC</h1>");
  expect(breakdown).toContain("<dt>Link valid until</dt><dd>Nov 8, 2026</dd>");
  for (const t of ["$497", "Prices valid until", "Recommended", ">Accept</h2>"]) expect(breakdown, t).not.toContain(t);
});

test("a section with no data keeps its h2 and shows one line (F15)", () => {
  expect(html).toMatch(new RegExp(`>${SECTION_TITLES.software}</span></h2><div[^>]*><p>${NO_SOFTWARE}</p></div>`));
  const appointment = contentOf({ pack: roiPack("appointment"), draft: { ...draft, pack_key: "appointment", figures: {} } });
  expect(appointment.time).toBeNull();
  const markup = render(appointment);
  expect(h2s(markup)).toEqual(["At a glance", ...titles, "Accept"]);
  expect(markup).toMatch(new RegExp(`>${SECTION_TITLES.time}</span></h2><div[^>]*><p>${escaped(NO_TIME)}</p></div>`));
});

test("options show grouped priced lines, bold subtotals, the totals per month and for 12 months, live within (PG17) and Price valid if signing by (PG1)", () => {
  for (const text of ["Option A: Growth", "Your new platform", "<strong>$1,497.00</strong>", "Total per location, per month", "Per location for 12 months", "$17,964.00", "$5,964.00", "Live within 7 days of signing (by Oct 16, 2026 if signed on Oct 9, 2026)", "Price valid if signing by Nov 8, 2026"])
    expect(html, text).toContain(text);
  expect(html).not.toContain("Live by");
  expect(html).not.toContain("if you sign today"); // PG17b: the date is the send day's, true on any later read
  const oneDay = render(contentOf({ offer: { ...offer, terms: { ...offer.terms, onboarding_days: 1 } } }));
  expect(oneDay).toContain("Live within 1 day of signing (by Oct 10, 2026 if signed on Oct 9, 2026)");
  expect(html).not.toContain("Estimate follow-up"); // its module is planned: hidden
  for (const text of ["Option B: Starter", "Option A: Growth, per location, per month", 'scope="rowgroup"', "Every lead in one place: what", "Every lead in one place: why", "Setup per location", "$2,500.00", "Annual prepay"])
    expect(html, text).toContain(text);
  expect(html.indexOf("Option A: Growth")).toBeLessThan(html.indexOf("Option B: Starter"));
  // F22a: the agency's own prices carry no label.
  const options = html.slice(html.indexOf('id="options"'), html.indexOf('id="guarantee"'));
  for (const word of ["Your figure", "Computed", "Assumption", "Source "]) expect(options, word).not.toContain(word);
});

test("options are cards with at most one Recommended badge: the marked plan when shown, none when the marked plan is not shown, Option A when none is marked (PG20), never picked by price", () => {
  const badges = (markup: string) =>
    [...markup.matchAll(new RegExp(`<div class="pv-plan pv-rec"><h3[^>]*>([^<]*)</h3><p class="pv-badge">Recommended</p>`, "g"))].map((m) => m[1]);
  expect(count(html, "Recommended")).toBe(1);
  expect(badges(html)).toEqual(["Option A: Growth"]); // the offer marks none: the first option
  const cheaperFirst = render(contentOf({ draft: { ...draft, option_a: "complete" }, offer: { ...offer, plans: { ...offer.plans, complete: { ...offer.plans.starter, name: "Complete" } } } }));
  expect(badges(cheaperFirst)).toEqual(["Option A: Complete"]); // still the first, whatever the prices
  const marked = (key: "starter" | "growth" | "complete") => render({ ...content, options: { ...content.options!, recommended: key } });
  expect(badges(marked("starter"))).toEqual(["Option B: Starter"]);
  expect(badges(marked("growth"))).toEqual(["Option A: Growth"]);
  expect(badges(marked("complete"))).toEqual([]); // marked, but neither option: no badge (PG20)
  for (const markup of [marked("starter"), cheaperFirst]) expect(count(markup, "Recommended")).toBe(1);
});

test("recommendedOption (PG20): none marked is Option A, a marked plan is its option when shown, and no option when it is not shown", () => {
  expect(recommendedOption(undefined, "growth", "starter")).toBe("a");
  expect(recommendedOption("growth", "growth", "starter")).toBe("a");
  expect(recommendedOption("starter", "growth", "starter")).toBe("b");
  expect(recommendedOption("complete", "growth", "starter")).toBeNull();
});

test("the Accept page prints last and never shows on screen: a box per option, signature, name and date lines, next steps", () => {
  const accept = html.slice(html.indexOf('<section aria-labelledby="accept"'));
  expect(accept).toMatch(new RegExp(`^<section aria-labelledby="accept" class="pv-wrap pv-accept pv-printOnly">`));
  expect(html.indexOf('aria-labelledby="accept"')).toBeGreaterThan(html.indexOf('id="sources"'));
  for (const t of [
    "Tick one plan, sign and date this page, and send it back to Trifecta. Prices are those in section 5, valid if signing by Nov 8, 2026.",
    "Option A: Growth",
    "$1,497.00 per location, per month · Setup per location: $2,500.00 · Live within 7 days of signing (by Oct 16, 2026 if signed on Oct 9, 2026)",
    "Option B: Starter",
    "$497.00 per location, per month · Setup per location: $497.00",
    "Signed for Hartley HVAC",
    "Signature",
    "Name and title",
    ">Date<",
    "Onboarding:</strong> live within 7 days of the kickoff call.",
    "Book a call: https://cal.example.com/renan · Reply to: renan@example.com",
  ])
    expect(accept, t).toContain(t);
  expect(accept.match(new RegExp(`<span class="pv-box" aria-hidden="true">`, "g"))).toHaveLength(2);
  expect(accept).not.toContain("Recommended");
});

test("print hides the buttons and back links and prints the source links; the paper has no margin and the footer names the proposal (PG19)", () => {
  expect(between(html, 'id="next-steps"', 'id="ask"')).toContain(`<div class="pv-actions pv-noPrint">`);
  expect(html).toContain(`class="pv-block pv-back pv-noPrint">Back to the text</a>`);
  // No page margin anywhere, so no browser has room for its own header or footer (the URL, and so the token); no page numbers.
  expect(PROPOSAL_PRINT_CSS.match(/@page/g)).toHaveLength(1);
  expect(PROPOSAL_PRINT_CSS).toContain("@page { size: letter; margin: 0 }");
  expect(PROPOSAL_PRINT_CSS).not.toMatch(/:first|@bottom-|@top-|counter\(page|https?:|\/p\/|token/i);
  // The running footer is the view's own, on the public page only, and names the proposal with nothing else.
  expect(html).toMatch(/<p class="pv-runFoot">Trifecta · Proposal #12<\/p><\/article>$/);
  expect(html.indexOf('<div class="pv-paper">')).toBe(html.indexOf("</header>") + "</header>".length); // everything after the cover is padded
  expect(renderToStaticMarkup(createElement(ProposalView, { content, validUntil: "2026-11-08", embedded: "v2-" }))).not.toContain("pv-runFoot");
  // Only a whole number reaches the footer.
  for (const number of [-3, 1.5, Number.NaN]) expect(render({ ...content, number })).toContain('<p class="pv-runFoot">Trifecta</p>');
});

test("a frozen snapshot from before PG17, with no live_within_days, still renders its Live by date", () => {
  const older = structuredClone(content);
  for (const o of [older.options!.a, older.options!.b]) delete o.live_within_days;
  const markup = render(older);
  expect(count(markup, "Live by Oct 16, 2026")).toBe(4); // each card, and each plan on the Accept page
  expect(markup).not.toMatch(/undefined|Live within/);
});

test("a free line reads Included, and more than one location shows the figures for all of them", () => {
  const free = { ...offer, plans: { ...offer.plans, growth: { ...offer.plans.growth, groups: [{ title: "Your new platform", lines: [{ module: "crm" as const, title: "Every lead in one place", what: "w", why: "y", monthly_cents: 149_700 }, { module: "crm" as const, title: "Setup help", what: "w", why: "y", monthly_cents: 0 }] }] } } };
  const markup = render(contentOf({ offer: free, draft: { ...draft, locations: 3 } }));
  expect(markup).toContain("Included");
  expect(markup).toContain("<dt>Locations</dt><dd>3</dd>");
  for (const text of ["$4,491.00", "$7,500.00"]) expect(markup, text).toContain(text); // Growth monthly and setup for 3 locations
});

test("the proof section renders only when filled, with labels (PG2b)", () => {
  expect(html).not.toContain(PROOF_TITLE);
  const proof = contentOf({
    draft: { ...draft, missed_call_test: { date: "2026-10-07", placed: "10", answered: "4", recording_url: "https://example.com/rec.mp3" } },
    offer: { ...offer, terms: { ...offer.terms, demo_url: "https://demo.example.com" } },
  });
  const markup = render(proof);
  const list = h2s(markup);
  expect(list.indexOf(PROOF_TITLE)).toBe(list.indexOf(SECTION_TITLES.time) + 1);
  expect(list.indexOf(SECTION_TITLES.options)).toBe(list.indexOf(PROOF_TITLE) + 1);
  for (const text of ["Missed-call test on Oct 7, 2026", "Calls placed", "Answered", "Not answered", "60%", "(10 − 4) ÷ 10", "Open the demo workspace", 'href="https://demo.example.com"', "Listen to the recording", 'href="https://example.com/rec.mp3"'])
    expect(markup, text).toContain(text);
  const n = proof.sources.findIndex((s) => s.name === "Our missed-call test") + 1;
  expect(markup).toMatch(new RegExp(`>10</span> <a href="#source-${n}"`));
  expect(markup).toMatch(new RegExp(`>4</span> <a href="#source-${n}"`));
});

test("the Ask Claude section is reserved and hidden (PG2d)", () => {
  expect(html).toContain('<section id="ask" data-reserved="ask-claude" hidden=""></section>');
  expect(html.indexOf('id="ask"')).toBeGreaterThan(html.indexOf('id="next-steps"'));
  expect(html.indexOf('id="ask"')).toBeLessThan(html.indexOf('id="sources"'));
});

test("every table has a caption and header cells", () => {
  const tables = [...html.matchAll(/<table[\s\S]*?<\/table>/g)].map((m) => m[0]);
  expect(tables.length).toBeGreaterThan(0);
  expect(count(html, "<table")).toBe(count(html, "<caption"));
  for (const table of tables) {
    expect(table).toContain("<caption");
    expect(table).toMatch(/<th scope="col"/);
    expect(table).not.toMatch(/<th(?=[\s>])(?![^>]*scope=)/); // every th has a scope
  }
});

test("Source n links to the Sources list and back", () => {
  for (const text of ['href="#source-1"', 'id="cite-1"', 'id="source-1"', 'href="#cite-1"', 'aria-label="Back to the text where Source 1 is cited"'])
    expect(html, text).toContain(text);
  content.sources.forEach((s, i) => {
    const n = i + 1;
    expect(count(html, `id="cite-${n}"`), `cite-${n}`).toBe(1); // only the first citation carries the id
    expect(count(html, `id="source-${n}"`)).toBe(1);
    expect(html.indexOf(`id="cite-${n}"`)).toBeLessThan(html.indexOf('id="sources"'));
    if (s.url) expect(html).toContain(`<span class="pv-url">${s.url}</span>`); // printed only
  });
});

test("labels are words: Your figure, Source n, Assumption, Computed, each beside its number", () => {
  expect(html).toMatch(/>500<\/span> <span[^>]*>Your figure<\/span>/); // the business's calls
  expect(html).toMatch(/>\$250<\/span> <a href="#source-\d+"[^>]*>Source \d+<\/a>/); // HomeAdvisor's service call
  expect(html).toMatch(/>45%<\/span> <span[^>]*>Assumption<\/span>/); // the call-conversion figure, a vendor's until EN405
  expect(html).toMatch(/>\$1,496 to \$7,182<\/span> <span[^>]*>Assumption<\/span>/);
  expect(html).toMatch(/>1\.5<\/span> <span[^>]*>Computed<\/span>/); // break-even, with its formula and the benchmark's source
  expect(html).toContain("$497 ÷ $350, rounded up to the next tenth");
  expect(html).toContain("500 × 14% × 38% × 50% × 45% × $250"); // an assumption's formula shows too
  expect(html).not.toMatch(/(?:class|style)="[^"]*(?:text|bg)-(?:green|red|amber|yellow|emerald)/); // words, not colours
});

test("a need whose evidence is not verified shows its row and status, and No published figure yet as its why (PG16)", () => {
  const needs = html.slice(html.indexOf('id="needs"'), html.indexOf('id="money"'));
  const row = (need: string) => needs.slice(needs.indexOf(`>${need}</th>`), needs.indexOf("</tr>", needs.indexOf(`>${need}</th>`)));
  const hours = row("Office hours on phones, reminders and follow-up");
  expect(hours).toContain('data-label="Status"');
  expect(hours).toContain(">Live</span></td>");
  expect(hours).toMatch(/data-label="Why"[^>]*>No published figure yet<\/td>/);
  expect(needs).not.toContain("Hours saved are an assumption until your team logs them");
  expect(needs).not.toContain("Assumption");
  expect(row("Unsold replacement estimates")).toMatch(/A replacement averages about \$7,500 <a href="#source-1"/); // verified: cited
  expect(row("Calls nobody answers (mid-job, nights, summer)")).toMatch(/data-label="Why"[^>]*>No published figure yet<\/td>/); // a vendor's (EN405)
  // A stored snapshot that still holds a why with no source (built before PG16) shows the same words, never its text.
  const older = structuredClone(content);
  older.needs[3]!.why = "Plumbers answer about 74% of calls";
  const markup = render(older);
  expect(markup).not.toContain("Plumbers answer about 74% of calls");
  expect(count(markup, "No published figure yet")).toBe(2); // the hours row and the calls row (EN405)
});

test("the view shows Your figure for a business-evidence need and No published figure yet for an old version without the key", () => {
  const funding = contentOf({
    pack: roiPack("funding"),
    draft: { ...draft, pack_key: "funding", figures: own({ funded_deals_per_month: "10", average_fee_per_deal: "2000", partner_share_of_fee: "25", share_of_partner_fee_kept: "50" }), show_estimates: {} },
  });
  const why = (markup: string) => {
    const at = markup.indexOf(">Fees paid to a lender-side partner</th>");
    return markup.slice(markup.indexOf('data-label="Why"', at), markup.indexOf("</tr>", at));
  };
  expect(why(render(funding))).toMatch(/^data-label="Why"[^>]*>Set from your own split <span[^>]*>Your figure<\/span><\/td>$/);
  expect(why(render(funding))).not.toMatch(/Source|No published figure yet/);
  // At a glance cites a source, and the prospect's own figure has none: even with its module live, it never becomes the why line; the
  // next cited need leads instead.
  const hubLive = contentOf({ pack: roiPack("funding"), draft: { ...draft, pack_key: "funding", figures: own({ funded_deals_per_month: "10", average_fee_per_deal: "2000", partner_share_of_fee: "25", share_of_partner_fee_kept: "50" }), show_estimates: {} }, modules: live("crm", "lender_hub") });
  expect(hubLive.needs[0]!.why_business).toBe(true);
  const hubGlance = between(render(hubLive), 'id="glance"', 'id="needs"');
  expect(hubGlance).not.toMatch(/Set from your own split|Your figure<\/span>/);
  expect(hubGlance).toMatch(/<p class="pv-why">[^<]+<a href="#source-1" id="cite-1"[^>]*>Source 1<\/a>\. Covered by lender matching, live today\.<\/p>/);
  // A version stored before the key existed renders as before (PG16): its why text never shows without a source.
  const older = structuredClone(funding);
  delete older.needs[0]!.why_business;
  expect(why(render(older))).toMatch(/^data-label="Why"[^>]*>No published figure yet<\/td>$/);
  expect(render(older)).not.toContain("Set from your own split");
  // Without the prospect's figures there is no figure of theirs to show.
  const blank = render(contentOf({ pack: roiPack("funding"), draft: { ...draft, pack_key: "funding", figures: {}, show_estimates: {} } }));
  expect(why(blank)).toMatch(/^data-label="Why"[^>]*>No published figure yet<\/td>$/);
  expect(blank).not.toContain("Set from your own split");
});

test("an assumption is never cited, even when it carries a source number (PG5)", () => {
  const c = structuredClone(content);
  c.headline.money = { conservative: { ...c.headline.money!.conservative, source: 99 }, base: { ...c.headline.money!.base, source: 99 } };
  c.money.counted[0]!.base.source = 98;
  expect([c.headline.money.base.kind, c.money.counted[0]!.base.kind]).toEqual(["assumption", "assumption"]);
  const markup = render(c);
  expect(markup).not.toMatch(/#source-9[89]|Source 9[89]/);
  expect(markup).toMatch(/\(estimate\) <span[^>]*>Assumption<\/span><\/p>/); // at a glance: the label alone, no link
  expect(markup).toMatch(/<span[^>]*>Assumption<\/span>\. Section 2 monthly total/); // the cover: the label, then the formula
  // A computed figure that rests on a source keeps its citation (break-even on the benchmark job value).
  expect(markup).toMatch(/>1\.5<\/span> <span[^>]*>Computed<\/span> <a href="#source-\d+"/);
});

test("money reads counted rows, total, break-even, then planned rows last", () => {
  const markup = render(contentOf({ modules: live("crm", "ai_agents") }));
  const at = (text: string) => markup.indexOf(text);
  expect(at("Calls nobody answers (mid-job, nights, summer)</h3>")).toBeGreaterThan(at('id="money"'));
  expect(at("Monthly total")).toBeGreaterThan(at("Calls nobody answers (mid-job, nights, summer)</h3>"));
  expect(at("cover Option B")).toBeGreaterThan(at("Monthly total"));
  expect(at(`>${PLANNED_HEADING}</h3>`)).toBeGreaterThan(at("cover Option B"));
  expect(at(`>${PLANNED_HEADING}</h3>`)).toBeLessThan(at('id="software"'));
});

test("with nothing live, every estimate sits under the planned heading and the headline counts nothing", () => {
  const markup = render(contentOf({ modules: MODULES }));
  const money = markup.slice(markup.indexOf('id="money"'), markup.indexOf('id="software"'));
  expect(money).toContain(`>${PLANNED_HEADING}</h3>`);
  expect(money).not.toContain("Monthly total");
  const time = markup.slice(markup.indexOf('id="time"'), markup.indexOf('id="options"'));
  expect(time).toContain(`>${PLANNED_HEADING}</h3>`);
  expect(count(markup, "Not counted yet")).toBe(3);
});

test("with the wage hidden, time shows hours and no dollars (PG3)", () => {
  const markup = render(contentOf({ draft: { ...draft, figures: own({ inbound_calls_per_month: "500", cost_per_hour: "31.25" }), show_wage: false } }));
  const time = markup.slice(markup.indexOf('id="time"'), markup.indexOf('id="options"'));
  expect(time).toContain("20 h to 40 h");
  expect(time).not.toContain("$");
  // With the wage shown, the dollar value appears.
  expect(html.slice(html.indexOf('id="time"'), html.indexOf('id="options"'))).toContain("$400 to $1,000");
});

test("the note is an aside named for the sender", () => {
  expect(html).not.toContain("<aside");
  const markup = render(contentOf({ draft: { ...draft, note: "See you Tuesday." } }));
  expect(markup).toMatch(/<aside aria-label="A note from Trifecta"[^>]*>[\s\S]*See you Tuesday\.[\s\S]*<\/aside>/);
});

test("guarantee and next steps: the metric, refund, what we do not promise, the actions and a print-only contact line", () => {
  for (const text of ["At least 98% of calls that reach our line are answered", "If we miss it in a calendar month", "What we do not promise", "We do not promise a number of jobs",
    "<strong>Onboarding:</strong> live within 7 days of the kickoff call.", 'href="https://cal.example.com/renan"', ">Book a call</a>", ">Reply to accept</a>",
    'href="mailto:renan@example.com?subject=Proposal%20P-12%3A%20I&#x27;d%20like%20to%20go%20ahead"', "https://cal.example.com/renan", "renan@example.com"])
    expect(html, text).toContain(text);
  expect(between(html, 'id="next-steps"', 'id="ask"')).toContain(`<p class="pv-contact pv-printOnly">Book a call: https://cal.example.com/renan · Reply to: renan@example.com</p>`);
});

test("the markup holds no link token or proposal path", () => expect(html).not.toMatch(/\/p\/[A-Za-z0-9_-]{43}/));

test("the view uses no dark: utilities", () => expect(readFileSync("src/components/proposal-view.tsx", "utf8")).not.toMatch(/dark:|@\/components\/ui\/button/)); // F26

// Audit Task 14 (spec §10.4): What we found leads when the snapshot has it; older snapshots render as before (the tests above).
test("found renders as section 01 What we found, each gap labelled Seen with its source; money is 03 and the legend explains Seen", () => {
  const source = { name: "The pages of your site we read", url: "https://hartley.example/", date: "Oct 8, 2026", kind: "what we observed" };
  const audit = { id: 9, checked_on: "2026-10-08", reviewed_at: "2026-10-08T20:00:00Z", tools: [], findings: [{ id: 1, sentence: "We did not find a way to book online on the 9 pages we read.", source }] };
  const markup = render(contentOf({ draft: { ...draft, audit: { id: 9, found: [1] } }, audit }));
  expect(numbered(markup).slice(0, 4)).toEqual(["At a glance", "01 What we found", "02 What you need and why", "03 Money you could recover (estimate)"]);
  const found = text(between(markup, 'id="found"', "</section>"));
  expect(found).toContain("What we observed when we checked your business.");
  expect(found).toContain("We did not find a way to book online on the 9 pages we read. Seen Oct 8, 2026 Source 1");
  expect(text(between(markup, 'id="sources"', "</ol>"))).toContain("The pages of your site we read, what we observed, Oct 8, 2026");
  expect(text(markup)).toContain("Seensomething we observed on your site, in a test or on a public listing.");
  expect(markup).toContain("The figures in section 3 are estimates");
  expect(markup).toMatch(/<section aria-labelledby="found" class="pv-wrap pv-sec pv-first">/);
  expect(markup).not.toMatch(/<section aria-labelledby="needs" class="[^"]*pv-first/);
  // without it, no Seen in the legend
  expect(text(html)).not.toContain("Seensomething we observed");
});

// Review M-8, Ruling EN407: the observation sentence is true for every item. A person's checks come days after the start, so the sentence
// names no day, and each item reads its own day (its source's), never the audit's start day.
test("each found item reads the day it was observed, and the sentence names none (EN407)", () => {
  const observed = (date: string, name: string) => ({ name, url: null, date, kind: "what we observed" });
  const audit = { id: 9, checked_on: "2026-10-08", reviewed_at: "2026-10-12T20:00:00Z", tools: [], findings: [
    { id: 1, sentence: "We did not find a way to book online on the 9 pages we read.", source: { ...observed("Oct 8, 2026", "The pages of your site we read"), url: "https://hartley.example/" } },
    { id: 2, sentence: "Our call on Oct 10, 2026 at 2:14 pm rang out.", source: observed("Oct 10, 2026", "Our test calls and texts") },
  ] };
  const found = text(between(render(contentOf({ draft: { ...draft, audit: { id: 9, found: [1, 2] } }, audit })), 'id="found"', "</section>"));
  expect(found).not.toMatch(/when we checked your business on/);
  expect(found).toContain("rang out. Seen Oct 10, 2026 Source 2");
  expect(found).toContain("pages we read. Seen Oct 8, 2026 Source 1");
});

// Audit D re-review R-1: the call and the text share their source's name and address but not its day, so each is its own source entry and
// the text never reads the call's day
test("a call and a text from the same source, two days apart, each read their own day and cite their own entry (R-1)", () => {
  const tests = (date: string) => ({ name: "Our test calls and texts", url: null, date, kind: "what we observed" });
  const audit = { id: 9, checked_on: "2026-10-10", reviewed_at: "2026-10-14T20:00:00Z", tools: [], findings: [
    { id: 1, sentence: "Our call on Oct 10, 2026 at 2:14 pm rang out.", source: tests("Oct 10, 2026") },
    { id: 2, sentence: "Our text on Oct 13, 2026 at 10:02 am got no reply within a day.", source: tests("Oct 13, 2026") },
  ] };
  const c = contentOf({ draft: { ...draft, audit: { id: 9, found: [1, 2] } }, audit });
  expect(c.sources.slice(0, 2)).toEqual([tests("Oct 10, 2026"), tests("Oct 13, 2026")]);
  const found = text(between(render(c), 'id="found"', "</section>"));
  expect(found).toContain("rang out. Seen Oct 10, 2026 Source 1");
  expect(found).toContain("got no reply within a day. Seen Oct 13, 2026 Source 2");
});
