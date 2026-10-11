import { expect, test } from "vitest";
import { MODULE_KEYS, MODULES, TEXT_BACK_MESSAGE } from "@/lib/proposals/modules";
import { centsToText, DEFAULT_OFFER, MAX_PRICE_CENTS, offerFormSchema, offerReady, offerSaveProblems, offerSchema, PLAN_KEYS, tierNameProblems, toOfferForm, usdExact, type AgencyOffer, type OfferFormValues } from "@/lib/proposals/offer";
import { live, offer as storedFixture } from "../../fixtures/proposal";

type FormPlan = OfferFormValues["plans"]["starter"];
const line = (title: string, monthly: string, module = "crm") => ({ module, title, what: `${title}: what`, why: `${title}: why`, monthly });
const plan = (name: string, monthly = "", setup = "", groups: FormPlan["groups"] = []): FormPlan => ({ name, monthly, setup, usage: "", term: "", groups, includes: [], ai_tier: "" });
// The add-on, service and AI add-on fields as the page first shows them.
const { addon_prices, service_prices, ai } = toOfferForm(DEFAULT_OFFER);
const form: OfferFormValues = { addon_prices, service_prices, ai, plans: {
    starter: plan("Starter", "497", "497", [{ title: "Your new platform", lines: [line("Every lead in one place", "497")] }]),
    growth: plan("Growth", "1497", "2500", [{ title: "Your new platform", lines: [line("Every lead in one place", "997"), line("Moving your data over", "500")] }]),
    complete: plan("Complete") },
  annual_discount: "16.67", answer_rate: "98", text_share: "95", text_seconds: "60", pilot_days: "14", onboarding_days: "7", validity_days: "30",
  booking_url: "https://cal.example.com/renan", reply_email: "renan@example.com", demo_url: "", faq: [] };
const withGrowth = (groups: FormPlan["groups"], monthly = "1497") => ({ ...form, plans: { ...form.plans, growth: plan("Growth", monthly, "2500", groups) } });
const issues = (values: OfferFormValues) => { const r = offerFormSchema.safeParse(values); return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`); };
const planned = MODULE_KEYS.find((k) => MODULES[k].status === "planned")!; // stays valid when more modules go live
// An offer with no plan priced: DEFAULT_OFFER carries the launch prices, so the "Set your plan prices first" tests build their own.
const unpriced = (o: AgencyOffer): AgencyOffer => ({ ...o, plans: { starter: { ...o.plans.starter, monthly_cents: null, setup_cents: null, groups: [] }, growth: { ...o.plans.growth, monthly_cents: null, setup_cents: null, groups: [] }, complete: { ...o.plans.complete, monthly_cents: null, setup_cents: null, groups: [] } } });

test("the form becomes cents, basis points and whole numbers", () => {
  const r = offerFormSchema.safeParse(form);
  expect(r.success && r.data).toMatchObject({ plans: { starter: { monthly_cents: 49_700, setup_cents: 49_700 }, growth: { monthly_cents: 149_700, setup_cents: 250_000, groups: [{ title: "Your new platform", lines: [{ module: "crm", monthly_cents: 99_700 }, { monthly_cents: 50_000 }] }] }, complete: { monthly_cents: null, setup_cents: null, groups: [] } },
    annual_discount_bp: 1667, guarantee: { answer_rate_pct: 98, text_share_pct: 95, text_seconds: 60 }, terms: { pilot_days: 14, onboarding_days: 7, validity_days: 30, demo_url: "" }, faq: [] });
});
test.each([
  ["a negative price", "-1", "Enter an amount like 497 or 497.50"],
  ["more than $100 million", "100000000.01", "Use an amount up to $100,000,000.00"],
  ["three decimals", "497.001", "Enter an amount like 497 or 497.50"],
])("refuses %s", (_n, monthly, message) =>
  expect(issues({ ...form, plans: { ...form.plans, starter: plan("Starter", monthly, "497", form.plans.starter.groups) } })).toEqual([`plans.starter.monthly: ${message}`]));
test("prices accept a leading $, spaces and well-formed thousands commas, still to the exact cent", () => {
  const starter = (monthly: string, setup = "497") => offerFormSchema.safeParse({ ...form, plans: { ...form.plans, starter: plan("Starter", monthly, setup, [{ title: "Your new platform", lines: [line("Every lead in one place", monthly)] }]) } });
  const ok = starter(" $1,497.50 ", "$2,500");
  expect(ok.success && [ok.data.plans.starter.monthly_cents, ok.data.plans.starter.setup_cents, ok.data.plans.starter.groups[0]!.lines[0]!.monthly_cents]).toEqual([149_750, 250_000, 149_750]);
  for (const bad of ["1,49", "1,4970", "$", "$$5", "1.2.3", "$-5", "1 497", ",497"]) {
    const r = starter(bad);
    expect(!r.success && r.error.issues.map((i) => i.message), bad).toContain("Enter an amount like 497 or 497.50");
  }
});
test("a plan with no monthly fee cannot have priced lines", () => {
  expect(issues({ ...form, plans: { ...form.plans, complete: plan("Complete", "", "", [{ title: "A", lines: [line("x", "100")] }]) } }))
    .toEqual(["plans.complete.monthly: The line prices add up to $100.00, but the monthly fee is blank. Enter the fee, or set the line prices to 0."]);
  expect(issues({ ...form, plans: { ...form.plans, complete: plan("Complete", "", "", [{ title: "A", lines: [line("x", "0", planned)] }]) } })).toEqual([]);
});
test("a link with a username or password is refused", () => {
  const message = "Leave the username and password out of the link";
  expect(issues({ ...form, booking_url: "https://user:pw@cal.example.com/" })).toEqual([`booking_url: ${message}`]);
  expect(issues({ ...form, demo_url: "https://user@demo.example.com/" })).toEqual([`demo_url: ${message}`]);
  expect(issues({ ...form, demo_url: "https://demo.example.com/path?a=b@c" })).toEqual([]);
});
test("centsToText is built from whole numbers", () => {
  expect([0, 5, 99, 100, 149_700].map(centsToText)).toEqual(["0.00", "0.05", "0.99", "1.00", "1497.00"]);
  expect(centsToText(Number.MAX_SAFE_INTEGER)).toBe("90071992547409.91");
  expect(centsToText(MAX_PRICE_CENTS)).toBe("100000000.00");
});
test("a money field that is not an amount says how to write one", () => {
  expect(issues({ ...form, plans: { ...form.plans, starter: plan("Starter", "497.001", "abc", form.plans.starter.groups) } }))
    .toEqual(["plans.starter.monthly: Enter an amount like 497 or 497.50", "plans.starter.setup: Enter an amount like 497 or 497.50"]);
  expect(issues({ ...form, annual_discount: "x" })).toEqual(["annual_discount: Use a percent from 0 to 50"]);
});
test("the line prices must add up to the monthly fee", () => {
  expect(issues(withGrowth([{ title: "Your new platform", lines: [line("Every lead in one place", "900"), line("Moving your data over", "500")] }])))
    .toEqual(["plans.growth.monthly: The line prices add up to $1,400.00; the monthly fee is $1,497.00. Make them equal."]);
  expect(issues(withGrowth([]))).toEqual(["plans.growth.monthly: The line prices add up to $0.00; the monthly fee is $1,497.00. Make them equal."]);
  expect(issues(withGrowth([{ title: "A", lines: [line("x", "997.99")] }, { title: "B", lines: [line("y", "499.01")] }]))).toEqual([]); // cents across groups
  expect(issues(withGrowth([{ title: "A", lines: [line("x", "997.99")] }, { title: "B", lines: [line("y", "499.00")] }]))).toHaveLength(1); // one cent short
});
test("usdExact always shows cents", () => {
  expect(usdExact(149_700)).toBe("$1,497.00"); expect(usdExact(98_318)).toBe("$983.18"); expect(usdExact(0)).toBe("$0.00"); expect(usdExact(5_592_000)).toBe("$55,920.00");
});
test("a line on a module that is not live is priced 0", () => {
  expect(issues(withGrowth([{ title: "Your new platform", lines: [line("Every lead in one place", "997"), line("Coming soon", "500", planned)] }])))
    .toContain("plans.growth.groups.0.lines.1.monthly: Lines on modules that are not live are hidden from proposals; set this price to 0.");
  expect(issues(withGrowth([{ title: "Your new platform", lines: [line("Every lead in one place", "1497"), line("Coming soon", "0", planned)] }]))).toEqual([]);
});
test("a line is blank when its title, what, why and price are blank, whatever its module; a half-filled line or untitled group errors", () => {
  const blank = { module: "inbox", title: "", what: "", why: "", monthly: "" };
  const kept = form.plans.growth.groups[0]!;
  const r = offerFormSchema.safeParse(withGrowth([{ ...kept, lines: [...kept.lines, blank] }, { title: "", lines: [blank] }]));
  expect(r.success && r.data.plans.growth.groups).toHaveLength(1);
  expect(r.success && r.data.plans.growth.groups[0]!.lines).toHaveLength(2);
  expect(issues(withGrowth([{ ...kept, lines: [...kept.lines, { ...blank, module: "crm", title: "Half", monthly: "0" }] }])))
    .toEqual(["plans.growth.groups.0.lines.2.what: Fill this in or clear the line", "plans.growth.groups.0.lines.2.why: Fill this in or clear the line"]);
  expect(issues(withGrowth([{ ...kept, title: "" }]))).toEqual(["plans.growth.groups.0.title: Name this group or clear its lines"]);
  // A line with only a price is half-filled too.
  expect(issues(withGrowth([{ ...kept, lines: [...kept.lines, { ...blank, module: "crm", monthly: "5" }] }]))).toEqual([
    "plans.growth.groups.0.lines.2.title: Fill this in or clear the line", "plans.growth.groups.0.lines.2.what: Fill this in or clear the line", "plans.growth.groups.0.lines.2.why: Fill this in or clear the line"]);
  // A filled line must say what its price is.
  expect(issues(withGrowth([{ ...kept, lines: [...kept.lines, { ...line("Half", ""), module: "crm" }] }]))).toEqual(["plans.growth.groups.0.lines.2.monthly: Fill this in or clear the line"]);
});
test("an error lands on the typed row even when blank rows before it were dropped", () => {
  const blank = { module: "crm", title: "", what: "", why: "", monthly: "" };
  const kept = form.plans.growth.groups[0]!;
  expect(issues(withGrowth([{ title: "", lines: [blank] }, { ...kept, lines: [blank, ...kept.lines, { ...line("x", "1"), what: "" }] }])))
    .toEqual(["plans.growth.groups.1.lines.3.what: Fill this in or clear the line"]);
  // A stored-shape issue (a line price above the cap) is mapped back to the typed row as well.
  expect(issues(withGrowth([{ title: "", lines: [blank] }, { title: "A", lines: [blank, line("big", "100000000.01")] }], "0")))
    .toContain("plans.growth.groups.1.lines.1.monthly: Use an amount up to $100,000,000.00");
});
test("plan lines that mention text-back are refused while counsel has not confirmed", () => {
  const r = offerFormSchema.safeParse(withGrowth([{ title: "Your new platform", lines: [line("Missed-call text back", "1497")] }]));
  expect(r.success).toBe(false);
  expect(r.error!.issues.map((i) => i.message)).toContain(TEXT_BACK_MESSAGE);
});
test.each([
  ["the plan name", { name: "Text-back plan" }, "plans.growth.name"],
  ["usage", { usage: "Unlimited text back" }, "plans.growth.usage"],
  ["term", { term: "Texted back within a minute" }, "plans.growth.term"],
] as const)("text-back is refused in %s too (F18)", (_n, over, path) => {
  const got = issues({ ...form, plans: { ...form.plans, growth: { ...form.plans.growth, ...over } } });
  expect(got).toContainEqual(`${path}: ${TEXT_BACK_MESSAGE}`);
  expect(got).toHaveLength(1);
});
test("text-back is refused in a group title, a line's what and why, and a lookalike spelling", () => {
  const g = (over: object) => withGrowth([{ title: "Your new platform", lines: [{ ...line("Every lead in one place", "1497"), ...over }] }]);
  expect(issues(withGrowth([{ title: "Text‑back", lines: form.plans.growth.groups[0]!.lines }]))).toContain(`plans.growth.groups.0.title: ${TEXT_BACK_MESSAGE}`);
  expect(issues(g({ what: "We text the caller back" }))).toEqual([`plans.growth.groups.0.lines.0.what: ${TEXT_BACK_MESSAGE}`]);
  expect(issues(g({ why: "Tex­t-back" }))).toEqual([`plans.growth.groups.0.lines.0.why: ${TEXT_BACK_MESSAGE}`]);
  expect(issues(g({ title: "Context back" }))).toEqual([]); // no letter may come right before "text"
});
test("approved answers: a blank pair is dropped, a half-filled one errors, text-back is refused", () => {
  const r = offerFormSchema.safeParse({ ...form, faq: [{ question: "How long is setup?", answer: "Seven days." }, { question: "", answer: "" }] });
  expect(r.success && r.data.faq).toEqual([{ question: "How long is setup?", answer: "Seven days." }]);
  expect(issues({ ...form, faq: [{ question: "Is there a contract?", answer: "" }] })).toEqual(["faq.0.answer: Fill this in or clear the question"]);
  expect(issues({ ...form, faq: [{ question: "", answer: "No." }] })).toEqual(["faq.0.question: Fill this in or clear the question"]);
  expect(issues({ ...form, faq: [{ question: "", answer: "" }, { question: "Do you text back?", answer: "Yes" }] })).toEqual([`faq.1.question: ${TEXT_BACK_MESSAGE}`]);
  expect(issues({ ...form, faq: [{ question: "Is it good?", answer: "We text back at once" }] })).toEqual([`faq.0.answer: ${TEXT_BACK_MESSAGE}`]);
});

test("the stored shape: limits that no form field can reach are still held", () => {
  const o = offerFormSchema.parse(form);
  expect(offerSchema.safeParse(o).success).toBe(true);
  expect(offerSchema.safeParse({ ...o, extra: 1 }).success).toBe(false); // strict
  expect(offerSchema.safeParse({ ...o, plans: { ...o.plans, starter: { ...o.plans.starter, monthly_cents: MAX_PRICE_CENTS + 1, groups: [] } } }).success).toBe(false);
  expect(offerSchema.safeParse({ ...o, plans: { ...o.plans, starter: { ...o.plans.starter, monthly_cents: 49_700.5 } } }).success).toBe(false);
  const g = o.plans.growth.groups[0]!;
  const withLine = (l: object) => offerSchema.safeParse({ ...o, plans: { ...o.plans, growth: { ...o.plans.growth, groups: [{ ...g, lines: [{ ...g.lines[0]!, ...l }, g.lines[1]!] }] } } });
  expect(withLine({}).success).toBe(true);
  expect(withLine({ monthly_cents: null }).success).toBe(false); // a line's price is never null
  expect(withLine({ module: "nope" }).success).toBe(false);
});
test("limits: discount up to 50%, guarantee 50–100%, seconds 1–3600, days, https booking and demo links, an email, 6 groups, 12 lines a group, 20 answers", () => {
  const over = (o: Partial<OfferFormValues>) => issues({ ...form, ...o });
  expect(over({ annual_discount: "50" })).toEqual([]);
  expect(over({ annual_discount: "50.01" })).toEqual(["annual_discount: Use a percent from 0 to 50"]);
  expect(over({ answer_rate: "49" })).toEqual(["answer_rate: Use a percent from 50 to 100"]);
  expect(over({ answer_rate: "100", text_share: "50" })).toEqual([]);
  expect(over({ text_share: "101" })).toEqual(["text_share: Use a percent from 50 to 100"]);
  expect(over({ answer_rate: "97.5" })).toEqual(["answer_rate: Enter a whole number"]);
  expect(over({ text_seconds: "0" })).toEqual(["text_seconds: Use a number of seconds from 1 to 3600"]);
  expect(over({ text_seconds: "3600" })).toEqual([]);
  expect(over({ text_seconds: "3601" })).toEqual(["text_seconds: Use a number of seconds from 1 to 3600"]);
  expect(over({ pilot_days: "0" })).toEqual([]);
  expect(over({ pilot_days: "91" })).toEqual(["pilot_days: Use a number of days from 0 to 90"]);
  expect(over({ onboarding_days: "0" })).toEqual(["onboarding_days: Use a number of days from 1 to 90"]);
  expect(over({ validity_days: "91" })).toEqual(["validity_days: Use a number of days from 1 to 90"]);
  expect(over({ validity_days: "" })).toEqual(["validity_days: Enter a whole number"]);
  expect(over({ booking_url: "http://cal.example.com" })).toEqual(["booking_url: Use a link that starts with https://"]);
  expect(over({ demo_url: "https://demo.example.com/w/1" })).toEqual([]);
  expect(over({ demo_url: "https://demo example.com" })).toEqual(["demo_url: Use a link that starts with https://"]);
  expect(over({ demo_url: "javascript:alert(1)" })).toEqual(["demo_url: Use a link that starts with https://"]);
  expect(over({ demo_url: `https://example.com/${"a".repeat(500)}` })).toEqual(["demo_url: Use 500 characters or fewer"]);
  expect(over({ reply_email: "not an email" })).toEqual(["reply_email: Enter an email like name@example.com"]);
  expect(over({ reply_email: "" })).toEqual([]);
  expect(issues({ ...form, plans: { ...form.plans, growth: { ...form.plans.growth, name: "x".repeat(61) } } })).toEqual(["plans.growth.name: Use 60 characters or fewer"]);
  expect(issues({ ...form, plans: { ...form.plans, complete: plan("") } })).toEqual(["plans.complete.name: Enter a plan name"]);
  expect(issues({ ...form, plans: { ...form.plans, growth: { ...form.plans.growth, usage: "x".repeat(301) } } })).toEqual(["plans.growth.usage: Use 300 characters or fewer"]);
  const lines = (n: number) => Array.from({ length: n }, (_, i) => line(`Line ${i}`, "0"));
  expect(issues(withGrowth([{ title: "A", lines: [...lines(12), line("p", "1497")] }]))).toEqual(["plans.growth.groups.0.lines: Use 12 lines or fewer in a group"]);
  expect(issues(withGrowth([{ title: "A", lines: [...lines(11), line("p", "1497")] }]))).toEqual([]);
  const groups = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `Group ${i}`, lines: [line(`g${i}`, i === 0 ? "1497" : "0")] }));
  expect(issues(withGrowth(groups(6)))).toEqual([]);
  expect(issues(withGrowth(groups(7)))).toEqual(["plans.growth.groups: Use 6 groups or fewer"]);
  expect(issues(withGrowth([{ title: "x".repeat(61), lines: [line("p", "1497")] }]))).toEqual(["plans.growth.groups.0.title: Use 60 characters or fewer"]);
  expect(issues(withGrowth([{ title: "A", lines: [{ ...line("x".repeat(121), "1497") }] }]))).toContain("plans.growth.groups.0.lines.0.title: Use 120 characters or fewer");
  const faq = (n: number) => Array.from({ length: n }, (_, i) => ({ question: `Q${i}`, answer: `A${i}` }));
  expect(over({ faq: faq(20) })).toEqual([]);
  expect(over({ faq: faq(21) })).toEqual(["faq: Use 20 questions or fewer"]);
  expect(over({ faq: [{ question: "q".repeat(201), answer: "a" }] })).toEqual(["faq.0.question: Use 200 characters or fewer"]);
  expect(over({ faq: [{ question: "q", answer: "a".repeat(1001) }] })).toEqual(["faq.0.answer: Use 1000 characters or fewer"]);
});
test("a form that is not the right shape is refused, not thrown", () => {
  expect(offerFormSchema.safeParse({}).success).toBe(false);
  expect(offerFormSchema.safeParse(null).success).toBe(false);
});
test("offerReady needs Starter and the Option A plan priced", () => {
  const offer = offerFormSchema.parse(form);
  expect(offerReady(offer, "growth")).toBe(true);
  expect(offerReady(offer, "complete")).toBe(false);
  expect(offerReady(null, "growth")).toBe(false); // a proposal still needs a saved offer, even though DEFAULT_OFFER is priced
  expect(offerReady(unpriced(offer), "growth")).toBe(false);
  const noSetup = { ...offer, plans: { ...offer.plans, growth: { ...offer.plans.growth, setup_cents: null } } };
  expect(offerReady(noSetup, "growth")).toBe(false);
  expect(offerReady({ ...offer, plans: { ...offer.plans, starter: { ...offer.plans.starter, monthly_cents: 0 } } }, "growth")).toBe(true); // 0 is a price
});
test("DEFAULT_OFFER holds the agreed terms and the approved launch prices (FR72)", () => {
  expect(offerSchema.safeParse(DEFAULT_OFFER).success).toBe(true);
  expect(PLAN_KEYS.map((key) => DEFAULT_OFFER.plans[key].name)).toEqual(["Starter", "Growth", "Complete"]);
  expect(PLAN_KEYS.map((key) => [DEFAULT_OFFER.plans[key].monthly_cents, DEFAULT_OFFER.plans[key].setup_cents])).toEqual([[49_700, 49_700], [99_700, 149_700], [229_700, 299_700]]);
  expect(DEFAULT_OFFER).toMatchObject({ annual_discount_bp: 1667, guarantee: { answer_rate_pct: 98, text_share_pct: 95, text_seconds: 60 },
    terms: { pilot_days: 14, onboarding_days: 7, validity_days: 30, booking_url: "", reply_email: "", demo_url: "" }, faq: [] });
});
test("toOfferForm round-trips", () => expect(offerFormSchema.parse(toOfferForm(offerFormSchema.parse(form)))).toEqual(offerFormSchema.parse(form)));
test("toOfferForm writes cents as dollars, null as blank and basis points as a percent", () => {
  const f = toOfferForm(offerFormSchema.parse(form));
  expect(f.plans.growth).toMatchObject({ monthly: "1497.00", setup: "2500.00" });
  expect(f.plans.growth.groups[0]!.lines[0]).toMatchObject({ module: "crm", monthly: "997.00" });
  expect(f.plans.complete).toMatchObject({ monthly: "", setup: "" });
  expect(f).toMatchObject({ annual_discount: "16.67", answer_rate: "98", pilot_days: "14", demo_url: "" });
  expect(toOfferForm(DEFAULT_OFFER).plans.starter.monthly).toBe("497.00");
  expect(toOfferForm(unpriced(DEFAULT_OFFER)).plans.starter.monthly).toBe("");
});

test("recommended: one plan marked from the form, none by default, and the stored shape holds at most one", () => {
  const marked = offerFormSchema.parse({ ...form, recommended: "growth" });
  expect(PLAN_KEYS.map((key) => marked.plans[key].recommended)).toEqual([undefined, true, undefined]);
  expect(toOfferForm(marked).recommended).toBe("growth");
  const none = offerFormSchema.parse(form); // no field at all: an offer saved before the mark existed
  expect(PLAN_KEYS.some((key) => none.plans[key].recommended)).toBe(false);
  expect(offerFormSchema.parse({ ...form, recommended: "" })).toEqual(none);
  expect(toOfferForm(none).recommended).toBe("");
  expect(issues({ ...form, recommended: "gold" })).toEqual(["recommended: Choose a plan to recommend, or none"]);
  const twice = { ...marked, plans: { ...marked.plans, complete: { ...marked.plans.complete, recommended: true as const } } };
  expect(offerSchema.safeParse(twice).error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`)).toEqual(["plans.complete.recommended: Recommend one plan at most"]);
  expect(offerSchema.safeParse(JSON.parse(JSON.stringify(marked).replace('"recommended":true', '"recommended":false'))).success).toBe(false); // only the literal true
});

// Plans and entitlements (Task 1): what each plan includes, its AI tier, and the add-on, service and AI add-on prices.
const stored = offerFormSchema.parse(form);
const storedIssues = (o: unknown) => { const r = offerSchema.safeParse(o); return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`); };
const withPlan = (key: "starter" | "growth" | "complete", over: Partial<FormPlan>) => ({ ...form, plans: { ...form.plans, [key]: { ...form.plans[key], ...over } } });

test("a plan cannot list a core module, or one module twice", () => {
  expect(storedIssues({ ...stored, plans: { ...stored.plans, starter: { ...stored.plans.starter, includes: ["crm"] } } })).toEqual(["plans.starter.includes: Core modules are always included"]);
  expect(issues(withPlan("starter", { includes: ["calendar", "automations"] }))).toEqual(["plans.starter.includes: Core modules are always included"]);
  expect(issues(withPlan("growth", { includes: ["calendar", "calendar"] }))).toEqual(["plans.growth.includes: List each module once"]);
  expect(issues(withPlan("growth", { includes: ["nope"] }))).toEqual(["plans.growth.includes: Choose a module"]);
  expect(issues(withPlan("growth", { includes: ["calendar", "lender_hub", "white_label"] }))).toEqual([]); // a planned module may be ticked
});
test("an add-on price on a core module is refused", () => {
  expect(storedIssues({ ...stored, addons: { ...stored.addons, modules: { crm: { monthly_cents: 100, setup_cents: null } } } })).toEqual(["addons.modules.crm: Core modules are always included"]);
  expect(issues({ ...form, addon_prices: { ...form.addon_prices, automations: { monthly: "10", setup: "" } } })).toEqual(["addon_prices.automations: Core modules are always included"]);
  expect(issues({ ...form, addon_prices: { ...form.addon_prices, nope: { monthly: "10", setup: "" } } })).toEqual(["addon_prices.nope: Choose a module"]);
  expect(issues({ ...form, addon_prices: { ...form.addon_prices, lender_hub: { monthly: "abc", setup: "" } } })).toEqual(["addon_prices.lender_hub.monthly: Enter an amount like 497 or 497.50"]);
  expect(issues({ ...form, addon_prices: { ...form.addon_prices, lender_hub: { monthly: "", setup: "100000000.01" } } })).toEqual(["addon_prices.lender_hub.setup: Use an amount up to $100,000,000.00"]);
});
test("caps take blank as no cap and refuse a negative", () => {
  const capped = (ai_messages: string) => ({ ...form, ai: { ...form.ai, growth: { ...form.ai.growth, caps: { ...form.ai.growth.caps, ai_messages } } } });
  const r = offerFormSchema.safeParse(capped(""));
  expect(r.success && r.data.addons.ai.growth?.caps).toEqual({ ai_messages: null, ai_voice_minutes: 300 });
  const message = "Use a whole number, or leave it blank for no cap";
  for (const bad of ["-1", "1.5", "lots"]) expect(issues(capped(bad)), bad).toEqual([`ai.growth.caps.ai_messages: ${message}`]);
  expect(issues(capped("10000001"))).toEqual([`ai.growth.caps.ai_messages: ${message}`]);
  expect(issues(capped("10000000"))).toEqual([]);
  expect(storedIssues({ ...stored, addons: { ...stored.addons, ai: { growth: { caps: { ai_messages: -1 } } } } })).toEqual([`addons.ai.growth.caps.ai_messages: ${message}`]);
  expect(storedIssues({ ...stored, addons: { ...stored.addons, ai: { growth: { caps: { ai_messages: null } } } } })).toEqual([]);
});
test("an AI tier's name is 1 to 40 characters and its includes follow a plan's rules", () => {
  const tier = (over: Partial<OfferFormValues["ai"]["growth"]>) => ({ ...form, ai: { ...form.ai, unlimited: { ...form.ai.unlimited, ...over } } });
  expect(issues(tier({ name: " " }))).toEqual(["ai.unlimited.name: Name this tier"]);
  expect(issues(tier({ name: "x".repeat(41) }))).toEqual(["ai.unlimited.name: Use 40 characters or fewer"]);
  expect(issues(tier({ name: "Text-back Pro" }))).toEqual([`ai.unlimited.name: ${TEXT_BACK_MESSAGE}`]); // a raw text leaf like a plan name (F18)
  expect(issues(tier({ includes: ["crm"] }))).toEqual(["ai.unlimited.includes: Core modules are always included"]);
  expect(issues(tier({ monthly: "-5" }))).toEqual(["ai.unlimited.monthly: Enter an amount like 497 or 497.50"]);
  expect(issues({ ...form, service_prices: { ...form.service_prices, connection: { monthly: "x", setup: "" } } })).toEqual(["service_prices.connection.monthly: Enter an amount like 497 or 497.50"]);
});
test("an unknown AI tier on a plan is refused", () => {
  expect(storedIssues({ ...stored, plans: { ...stored.plans, starter: { ...stored.plans.starter, ai_tier: "gold" } } })).toEqual(["plans.starter.ai_tier: Choose an AI tier, or none"]);
  expect(issues(withPlan("starter", { ai_tier: "gold" }))).toEqual(["plans.starter.ai_tier: Choose an AI tier, or none"]);
  expect(storedIssues({ ...stored, addons: { ...stored.addons, ai: { gold: {} } } })).toHaveLength(1);
});
test("two tiers with one name still read; only the save refuses them (an old row always reads)", () => {
  const twins = { ...stored, addons: { ...stored.addons, ai: { growth: { name: "AI Plus" }, unlimited: { name: "  ai PLUS " } } } };
  expect(storedIssues(twins)).toEqual([]);
  expect(offerSchema.safeParse(twins).success).toBe(true);
  const message = "Give each tier its own name.";
  expect(tierNameProblems(twins)).toEqual([{ path: ["ai", "unlimited", "name"], message }]); // trimmed, without case; on the second tier's field
  // A name left out reads as its default, so Pro renamed to the default of Plus is a twin as well.
  expect(tierNameProblems({ ...stored, addons: { ...stored.addons, ai: { unlimited: { name: "AI Plus" } } } })).toEqual([{ path: ["ai", "unlimited", "name"], message }]);
  expect(tierNameProblems(stored)).toEqual([]);
  expect(tierNameProblems(DEFAULT_OFFER)).toEqual([]);
});
test("a row saved before this feature still reads", () => {
  // The stored fixture without includes or ai_tier, and with the addons the plans migration gave every existing row ('{}'), as a row
  // saved before this feature holds it.
  const plans = Object.fromEntries(PLAN_KEYS.map((key) => [key, { ...storedFixture.plans[key], includes: undefined, ai_tier: undefined }]));
  const r = offerSchema.safeParse(JSON.parse(JSON.stringify({ ...storedFixture, plans, addons: {} })));
  expect(r.success).toBe(true);
  // A row with no addons key at all reads the same, and so does one that saved only some of the parts.
  expect(offerSchema.parse(JSON.parse(JSON.stringify({ ...storedFixture, plans, addons: undefined }))).addons).toEqual({ modules: {}, ai: {}, services: {} });
  const services = { connection: { monthly_cents: 100, setup_cents: null } };
  expect(offerSchema.parse({ ...storedFixture, addons: { services } }).addons).toEqual({ modules: {}, ai: {}, services });
  expect(r.data!.addons).toEqual({ modules: {}, ai: {}, services: {} });
  expect(r.data!.plans.starter).not.toHaveProperty("includes");
  // Its form shows the defaults.
  const f = toOfferForm(r.data!);
  expect(f.plans.starter).toMatchObject({ includes: DEFAULT_OFFER.plans.starter.includes, ai_tier: "growth" });
  expect(f.plans.growth.ai_tier).toBe("unlimited");
  expect(f.ai.unlimited).toEqual({ name: "AI Pro", monthly: "97.00", includes: ["ai_agents"], caps: { ai_messages: "5000", ai_voice_minutes: "1500" } });
  expect(f.addon_prices).toEqual({ ai_agents: { monthly: "", setup: "497.00" }, white_label: { monthly: "49.00", setup: "297.00" } });
  expect(f.service_prices).toEqual({ connection: { monthly: "97.00", setup: "497.00" }, gated_connection: { monthly: "197.00", setup: "" }, content_service: { monthly: "497.00", setup: "197.00" } });
});
test("form values round-trip includes, the AI tier, add-on and service prices with setup fees, and the AI add-on", () => {
  const typed: OfferFormValues = {
    ...withPlan("starter", { includes: ["inbox", "calendar"], ai_tier: "unlimited" }),
    addon_prices: { ...form.addon_prices, lender_hub: { monthly: "97", setup: "297" }, white_label: { monthly: "", setup: "" } },
    service_prices: { ...form.service_prices, gated_connection: { monthly: "197", setup: "1500" } },
    ai: { growth: { name: "AI Plus", monthly: "50", includes: [], caps: { ai_messages: "1000", ai_voice_minutes: "" } }, unlimited: { ...form.ai.unlimited, name: " AI Max " } },
  };
  const o = offerFormSchema.parse(typed);
  expect(o.plans.starter).toMatchObject({ includes: ["inbox", "calendar"], ai_tier: "unlimited" });
  expect(o.plans.growth).toMatchObject({ includes: [], ai_tier: null });
  expect(o.addons.modules).toEqual({ ai_agents: { monthly_cents: null, setup_cents: 49_700 }, white_label: { monthly_cents: null, setup_cents: null }, lender_hub: { monthly_cents: 9_700, setup_cents: 29_700 } });
  expect(o.addons.services.gated_connection).toEqual({ monthly_cents: 19_700, setup_cents: 150_000 });
  expect(o.addons.ai).toEqual({
    growth: { name: "AI Plus", monthly_cents: 5_000, includes: [], caps: { ai_messages: 1000, ai_voice_minutes: null } },
    unlimited: { name: "AI Max", monthly_cents: 9_700, includes: ["ai_agents"], caps: { ai_messages: 5000, ai_voice_minutes: 1500 } },
  });
  expect(offerFormSchema.parse(toOfferForm(o))).toEqual(o);
  expect(toOfferForm(o).addon_prices.lender_hub).toEqual({ monthly: "97.00", setup: "297.00" });
});

const priced = (lines: { module: string; monthly: string }[], over: Partial<FormPlan> = {}) =>
  offerFormSchema.parse(withPlan("starter", { groups: [{ title: "Your platform", lines: lines.map((l) => line(`On ${l.module}`, l.monthly, l.module)) }], ...over }));
test("offerSaveProblems flags a live module line the plan does not include", () => {
  const registry = live("crm", "lender_hub");
  const o = priced([{ module: "crm", monthly: "400" }, { module: "lender_hub", monthly: "97" }, { module: "campaigns", monthly: "0" }]);
  expect(offerSaveProblems(o, registry)).toEqual([
    { path: ["plans", "starter", "includes"], message: "This plan has a line on Lender matching, submissions and commissions but does not include it. Tick it under What this plan includes, or remove the line." },
  ]);
  expect(offerSaveProblems(priced([{ module: "crm", monthly: "400" }, { module: "lender_hub", monthly: "97" }], { includes: ["lender_hub"] }), registry)).toEqual([]);
  expect(offerSaveProblems(o, live("crm"))).toEqual([]); // a planned module's line is hidden from proposals, so it is not checked
  expect(offerSaveProblems(stored, live("crm", "campaigns"))).toEqual([]); // core lines never need ticking
});
test("offerSaveProblems accepts a line on a module the plan's AI tier includes", () => {
  const registry = live("crm", "ai_agents");
  const lines = [{ module: "crm", monthly: "497" }, { module: "ai_agents", monthly: "0" }];
  expect(offerSaveProblems(priced(lines, { ai_tier: "growth" }), registry)).toEqual([]);
  expect(offerSaveProblems(priced(lines, { ai_tier: "" }), registry)).toEqual([
    { path: ["plans", "starter", "includes"], message: "This plan has a line on AI receptionist but does not include it. Tick it under What this plan includes, or remove the line." },
  ]);
  // An old row reads with the defaults: Starter includes AI Plus, which includes the AI receptionist.
  const old = JSON.parse(JSON.stringify({ ...priced(lines), addons: undefined }));
  delete old.plans.starter.includes;
  delete old.plans.starter.ai_tier;
  expect(offerSaveProblems(offerSchema.parse(old), registry)).toEqual([]);
});
