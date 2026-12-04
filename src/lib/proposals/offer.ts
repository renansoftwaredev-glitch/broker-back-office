import { z } from "zod";
import { toCents } from "@/lib/money";
import { AI_TIERS, DEFAULT_SETUP, isCore, offerSetup, USAGE_METRIC_KEYS, type AiTier, type Price, type UsageMetric } from "@/lib/plans/setup";
import { typedCents } from "./figure";
import { isLive, MODULE_KEYS, MODULES, TEXT_BACK, TEXT_BACK_CLEARED, TEXT_BACK_MESSAGE, type ModuleKey, type ModuleRegistry } from "./modules";
import { PLAN_KEYS, type PlanKey, usdExact } from "./plan-keys";

// The agency's plans and prices (spec §7). FR72: pricing.md's approved launch prices; owners change them on Plans and prices. Money is
// integer cents.

// The cap in src/lib/actions/billing.ts.
export const MAX_PRICE_CENTS = 10_000_000_000;
// How many groups a plan holds, lines a group holds and approved answers the offer holds.
export const MAX_GROUPS = 6;
export const MAX_LINES = 12;
export const MAX_FAQ = 20;

// "$4,660.00" (usdExact) and the plan keys live in plan-keys.ts, which has no zod, for the client components that need only them.
export { PLAN_KEYS, type PlanKey, usdExact };

// The reminder under every free text a prospect may read: the proposal's note, and each plan's usage, term and line texts.
export const NO_PROMISES = "No promises of revenue, jobs or return.";

// "How to use" on Plans and prices. Each sentence is what the CRM does today: build.ts makes the proposal from the offer, proposal-view.tsx
// shows it, and a sent version is a frozen copy (proposal_versions takes no update; PG15). Kept here so the page and the form share them.
export const OFFER_HELP = {
  intro: [
    "This is your price list. Every proposal's \"Your options\" section is built from it: Option A is Growth or Complete, whichever you pick in the proposal editor, and Option B is always Starter.",
    "Saving here changes the proposals you send from now on. A proposal already sent keeps a frozen copy of the prices it was sent with; sending it again sends a new version with the prices saved here.",
    "Sending a proposal with options stays off until Starter and the Option A plan have a monthly and a setup fee and the booking link and reply email are set and saved; a breakdown needs only the booking link.",
  ],
  starter: "Always Option B on a proposal. The prospect sees its name, fees, lines, usage and term on the option card, as in the preview.",
  optionA: "Option A on a proposal when you pick it in the proposal editor. The prospect sees its name, fees, lines, usage and term on the option card, as in the preview.",
  lines:
    "Each group is a bold row with its subtotal and each line a priced row under it; the lines must add up to the monthly fee, to the cent. A line priced 0 shows as \"Included\", and a line on a module that is not live is hidden from proposals, so it must be priced 0.",
  groupExample: 'For example "Your new platform".',
  lineExample: 'For example "Every lead in one place".',
  recommended:
    "Recommend one plan below, and a proposal that shows it puts the Recommended badge on it; a proposal that does not show it has no badge. With no plan recommended, the badge goes on Option A.",
  annual: "Each option card shows the annual prepay price per location: 12 months of the monthly fee, less this percent. 16.67 is about two months free.",
  guarantee: "The proposal's Guarantee section promises each of these only once the service it measures is live: calls answered needs the AI receptionist, texts in time needs texting.",
  counsel: 'Counsel reviews the guarantee and the "What we do not promise" text before the first send.',
  terms:
    "Pilot and onboarding days show under the proposal's Next steps, and onboarding also gives each option its \"Live within N days of signing\". Prices valid for sets the first \"Price valid if signing by\" date in the proposal editor; Book a call opens the booking link and Reply to accept writes to the reply email.",
  proof: `An optional link: the proposal's "See it working" section shows it as "Open the demo workspace".`,
  faq: "Saved with your plans and prices. No proposal shows them to prospects yet.",
  includes: "Ticked modules are on for every client on this plan. A module marked Coming soon is included when it ships; proposals never sell it before then.",
  aiTier: "An AI tier this plan includes, at no extra price.",
  addonPrices:
    "The flat monthly price per location of a module sold to one client on its own, and its one-time setup fee. The monthly price is added to that client's fee when the fee follows the plan.",
  services: "Work we do rather than a feature we switch on. Billed by hand.",
  aiAddon:
    "Sold like GoHighLevel's AI add-on: a flat monthly price per location, with a fair-use cap per location each month instead of a charge per use. The platform's own accounts are never capped.",
} as const;

// "497.00": cents as the text a form field shows.
// Built from whole numbers, so a large value stays exact.
export const centsToText = (cents: number): string => `${cents < 0 ? "-" : ""}${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;

// `monthly_cents` is this line's price per location, per month (PG1).
export type OfferLine = { module: ModuleKey; title: string; what: string; why: string; monthly_cents: number };
export type OfferGroup = { title: string; lines: OfferLine[] };
// `recommended`: the owner marks this plan for the proposal's Recommended badge (PG18); at most one plan, none by default.
// `includes` (non-core modules) and `ai_tier` are absent on a plan saved before plans and entitlements: offerSetup reads the default then.
export type OfferPlan = {
  name: string;
  monthly_cents: number | null;
  setup_cents: number | null;
  usage: string;
  term: string;
  groups: OfferGroup[];
  recommended?: true;
  includes?: ModuleKey[];
  ai_tier?: AiTier | null;
};
// Priced work the app does not switch on, billed by hand (plans spec §5.1).
export const SERVICE_KEYS = ["connection", "gated_connection", "content_service"] as const;
export type ServiceKey = (typeof SERVICE_KEYS)[number];
// Approved answers for the later Ask Claude panel (PG2d). Nothing renders them yet.
export type FaqEntry = { question: string; answer: string };
export type AgencyOffer = {
  plans: Record<PlanKey, OfferPlan>;
  annual_discount_bp: number;
  guarantee: { answer_rate_pct: number; text_share_pct: number; text_seconds: number };
  terms: { pilot_days: number; onboarding_days: number; validity_days: number; booking_url: string; reply_email: string; demo_url: string };
  faq: FaqEntry[];
  // Add-on prices per module, the two AI tiers and the services (plans spec §5.1). A missing part reads as its default (offerSetup).
  addons: {
    modules: Partial<Record<ModuleKey, Price>>;
    ai: Partial<Record<AiTier, { name?: string; monthly_cents?: number | null; includes?: ModuleKey[]; caps?: Partial<Record<UsageMetric, number | null>> }>>;
    services: Partial<Record<ServiceKey, Price>>;
  };
};

const MONEY_MESSAGE = "Enter an amount like 497 or 497.50";
const DISCOUNT_MESSAGE = "Use a percent from 0 to 50";
const HTTPS_MESSAGE = "Use a link that starts with https://";
const CORE_MESSAGE = "Core modules are always included";
const CAP_MESSAGE = "Use a whole number, or leave it blank for no cap";

const chars = (max: number) => z.string().max(max, `Use ${max} characters or fewer`);
const required = (max: number, message: string) => z.string().min(1, message).max(max, `Use ${max} characters or fewer`);
const whole = (min: number, max: number, message: string) => z.number().int(message).min(min, message).max(max, message);
const cents = z.number().int().min(0).max(MAX_PRICE_CENTS, `Use an amount up to ${usdExact(MAX_PRICE_CENTS)}`);

const NO_CREDENTIALS_MESSAGE = "Leave the username and password out of the link";
// null when `link` is "" or an https:// link with a host and no username or password; otherwise what is wrong.
function linkProblem(link: string): string | null {
  if (link === "") return null;
  if (!/^https:\/\/\S+$/.test(link)) return HTTPS_MESSAGE;
  try {
    const url = new URL(link);
    if (url.hostname === "") return HTTPS_MESSAGE;
    return url.username !== "" || url.password !== "" ? NO_CREDENTIALS_MESSAGE : null;
  } catch {
    return HTTPS_MESSAGE;
  }
}
// A link that starts with https:// and has a host, or "" (nothing set).
export const httpsLinkOrBlank = chars(500).check((ctx) => {
  const message = linkProblem(ctx.value);
  if (message !== null) ctx.issues.push({ code: "custom", message, input: ctx.value });
});

const lineSchema = z.strictObject({
  module: z.enum(MODULE_KEYS),
  title: required(120, "Fill this in"),
  what: required(300, "Fill this in"),
  why: required(300, "Fill this in"),
  monthly_cents: cents,
});
const groupSchema = z.strictObject({
  title: required(60, "Name this group"),
  lines: z.array(lineSchema).max(MAX_LINES, `Use ${MAX_LINES} lines or fewer in a group`),
});
// Rulings EN260 and EN368: the inbox and the calendar became core after offers were saved listing them in a plan or pricing them. A saved
// offer still reads: the key is left out (it is on for every client anyway), never refused. The other core keys always were core, so they
// are still refused.
const BECAME_CORE: readonly ModuleKey[] = ["inbox", "calendar"];
// What a plan or an AI tier includes: non-core modules, each once.
const moduleList = z
  .array(z.enum(MODULE_KEYS, { error: "Choose a module" }))
  .overwrite((keys) => keys.filter((key) => !BECAME_CORE.includes(key)))
  .check((ctx) => {
  if (ctx.value.some(isCore)) ctx.issues.push({ code: "custom", message: CORE_MESSAGE, input: ctx.value });
  if (new Set(ctx.value).size !== ctx.value.length) ctx.issues.push({ code: "custom", message: "List each module once", input: ctx.value });
});
const planSchema = z.strictObject({
  name: required(60, "Enter a plan name"),
  monthly_cents: cents.nullable(),
  setup_cents: cents.nullable(),
  usage: chars(300),
  term: chars(300),
  groups: z.array(groupSchema).max(MAX_GROUPS, `Use ${MAX_GROUPS} groups or fewer`),
  recommended: z.literal(true).optional(),
  includes: moduleList.optional(),
  ai_tier: z.enum(AI_TIERS, { error: "Choose an AI tier, or none" }).nullable().optional(),
});
const priceSchema = z.strictObject({ monthly_cents: cents.nullable(), setup_cents: cents.nullable() });
// A row saved before plans and entitlements holds addons '{}' (the plans migration's column default), or none at all: each part it lacks
// reads as none saved, so that part takes its default (offerSetup).
const addonsSchema = z
  .strictObject({
    modules: z
      .partialRecord(z.enum(MODULE_KEYS, { error: "Choose a module" }), priceSchema)
      .overwrite((prices) => Object.fromEntries(Object.entries(prices).filter(([key]) => !BECAME_CORE.includes(key as ModuleKey))))
      .check((ctx) => {
        for (const key of Object.keys(ctx.value) as ModuleKey[]) if (isCore(key)) ctx.issues.push({ code: "custom", message: CORE_MESSAGE, input: ctx.value, path: [key] });
      })
      .default(() => ({})),
    ai: z
      .partialRecord(
        z.enum(AI_TIERS, { error: "Choose an AI tier" }),
        z.strictObject({
          name: required(40, "Name this tier").optional(),
          monthly_cents: cents.nullable().optional(),
          includes: moduleList.optional(),
          caps: z.partialRecord(z.enum(USAGE_METRIC_KEYS), whole(0, 10_000_000, CAP_MESSAGE).nullable()).optional(),
        }),
      )
      .default(() => ({})),
    services: z.partialRecord(z.enum(SERVICE_KEYS), priceSchema).default(() => ({})),
  })
  .default(() => ({ modules: {}, ai: {}, services: {} }));
const percent = whole(50, 100, "Use a percent from 50 to 100");

// The stored shape: it parses a row's plans, guarantee, terms, annual_discount_bp, faq and addons together.
export const offerSchema: z.ZodType<AgencyOffer> = z
  .strictObject({
    plans: z.strictObject({ starter: planSchema, growth: planSchema, complete: planSchema }),
    annual_discount_bp: whole(0, 5000, DISCOUNT_MESSAGE),
    guarantee: z.strictObject({
      answer_rate_pct: percent,
      text_share_pct: percent,
      text_seconds: whole(1, 3600, "Use a number of seconds from 1 to 3600"),
    }),
    terms: z.strictObject({
      pilot_days: whole(0, 90, "Use a number of days from 0 to 90"),
      onboarding_days: whole(1, 90, "Use a number of days from 1 to 90"),
      validity_days: whole(1, 90, "Use a number of days from 1 to 90"),
      booking_url: httpsLinkOrBlank,
      reply_email: chars(254).refine((email) => email === "" || z.email().safeParse(email).success, "Enter an email like name@example.com"),
      demo_url: httpsLinkOrBlank,
    }),
    faq: z.array(z.strictObject({ question: required(200, "Fill this in"), answer: required(1000, "Fill this in") })).max(MAX_FAQ, `Use ${MAX_FAQ} questions or fewer`),
    addons: addonsSchema,
  })
  .check((ctx) => {
    const offer = ctx.value;
    const issue = (message: string, path: (string | number)[]) => ctx.issues.push({ code: "custom", message, input: offer, path });
    // Each raw text leaf on its own, never joined or stringified (F18).
    const refuse = (text: string, path: (string | number)[]) => {
      if (!TEXT_BACK_CLEARED && TEXT_BACK.test(text)) issue(TEXT_BACK_MESSAGE, path);
    };
    const marked = PLAN_KEYS.filter((key) => offer.plans[key].recommended);
    for (const key of marked.slice(1)) issue("Recommend one plan at most", ["plans", key, "recommended"]);
    for (const key of PLAN_KEYS) {
      const plan = offer.plans[key];
      const at = ["plans", key];
      refuse(plan.name, [...at, "name"]);
      refuse(plan.usage, [...at, "usage"]);
      refuse(plan.term, [...at, "term"]);
      let sum = 0;
      plan.groups.forEach((group, g) => {
        refuse(group.title, [...at, "groups", g, "title"]);
        group.lines.forEach((line, l) => {
          sum += line.monthly_cents;
          for (const field of ["title", "what", "why"] as const) refuse(line[field], [...at, "groups", g, "lines", l, field]);
        });
      });
      // A fee left blank cannot have priced lines.
      if (plan.monthly_cents === null && sum > 0) {
        issue(`The line prices add up to ${usdExact(sum)}, but the monthly fee is blank. Enter the fee, or set the line prices to 0.`, [...at, "monthly_cents"]);
      }
      // PG1: the lines add up to the fee, to the cent. A fee over the cap already has its own message.
      if (plan.monthly_cents !== null && plan.monthly_cents <= MAX_PRICE_CENTS && sum !== plan.monthly_cents) {
        issue(`The line prices add up to ${usdExact(sum)}; the monthly fee is ${usdExact(plan.monthly_cents)}. Make them equal.`, [...at, "monthly_cents"]);
      }
    }
    offer.faq.forEach((entry, i) => {
      refuse(entry.question, ["faq", i, "question"]);
      refuse(entry.answer, ["faq", i, "answer"]);
    });
    for (const key of AI_TIERS) {
      const name = offer.addons.ai[key]?.name;
      if (name !== undefined) refuse(name, ["addons", "ai", key, "name"]);
    }
  });

// Text as typed. `recommended` is the plan key the owner marked, or "" (or absent) for none. A plan's `ai_tier` is "" for none; a blank
// price is none set, and a blank cap is no cap.
type PriceForm = { monthly: string; setup: string };
export type OfferFormValues = {
  plans: Record<
    PlanKey,
    {
      name: string;
      monthly: string;
      setup: string;
      usage: string;
      term: string;
      groups: { title: string; lines: { module: string; title: string; what: string; why: string; monthly: string }[] }[];
      includes: string[];
      ai_tier: string;
    }
  >;
  annual_discount: string;
  answer_rate: string;
  text_share: string;
  text_seconds: string;
  pilot_days: string;
  onboarding_days: string;
  validity_days: string;
  booking_url: string;
  reply_email: string;
  demo_url: string;
  faq: { question: string; answer: string }[];
  recommended?: string;
  addon_prices: Record<string, PriceForm>;
  service_prices: Record<ServiceKey, PriceForm>;
  ai: Record<AiTier, { name: string; monthly: string; includes: string[]; caps: Record<UsageMetric, string> }>;
};

const formPlan = z.object({
  name: z.string(),
  monthly: z.string(),
  setup: z.string(),
  usage: z.string(),
  term: z.string(),
  groups: z.array(z.object({ title: z.string(), lines: z.array(z.object({ module: z.string(), title: z.string(), what: z.string(), why: z.string(), monthly: z.string() })) })),
  includes: z.array(z.string()),
  ai_tier: z.string(),
});
const formPrice = z.object({ monthly: z.string(), setup: z.string() });
const formShape = z.object({
  plans: z.object({ starter: formPlan, growth: formPlan, complete: formPlan }),
  annual_discount: z.string(),
  answer_rate: z.string(),
  text_share: z.string(),
  text_seconds: z.string(),
  pilot_days: z.string(),
  onboarding_days: z.string(),
  validity_days: z.string(),
  booking_url: z.string(),
  reply_email: z.string(),
  demo_url: z.string(),
  faq: z.array(z.object({ question: z.string(), answer: z.string() })),
  recommended: z.string().optional(),
  addon_prices: z.record(z.string(), formPrice),
  service_prices: z.record(z.enum(SERVICE_KEYS), formPrice),
  ai: z.record(z.enum(AI_TIERS), z.object({ name: z.string(), monthly: z.string(), includes: z.array(z.string()), caps: z.record(z.enum(USAGE_METRIC_KEYS), z.string()) })),
});

const blank = (text: string) => text.trim() === "";
type Path = (string | number)[];
// For each plan: the typed index of every kept group, and of every kept line in it. Blank rows are dropped, so a stored index
// is not always the typed one.
type Kept = Record<PlanKey, { groups: number[]; lines: number[][] }>;

// The stored path of an issue, as the path of the field the person typed in.
function formPath(path: PropertyKey[], kept: Kept, faq: number[]): PropertyKey[] {
  const [root, a, b, c, d, e, f] = path;
  const out = [...path];
  if (root === "plans" && typeof a === "string" && a in kept) {
    if (b === "recommended") return ["recommended"];
    if (b === "includes") return ["plans", a, "includes"];
    if (b === "monthly_cents") out[2] = "monthly";
    else if (b === "setup_cents") out[2] = "setup";
    else if (b === "groups" && typeof c === "number") {
      const plan = kept[a as PlanKey];
      out[3] = plan.groups[c] ?? c;
      if (d === "lines" && typeof e === "number") {
        out[5] = plan.lines[c]?.[e] ?? e;
        if (f === "monthly_cents") out[6] = "monthly";
      }
    }
  } else if (root === "faq" && typeof a === "number") out[1] = faq[a] ?? a;
  else if (root === "annual_discount_bp") return ["annual_discount"];
  else if (root === "guarantee" && typeof a === "string") return [a.replace(/_pct$/, "")]; // answer_rate_pct, text_share_pct and text_seconds are typed in answer_rate, text_share and text_seconds
  else if (root === "terms" && typeof a === "string") return [a];
  else if (root === "addons" && typeof a === "string") {
    // addons.modules.<key>.monthly_cents is typed in addon_prices.<key>.monthly; an includes issue lands on the list, not one entry.
    const rest = path.slice(2).map((p) => (p === "monthly_cents" ? "monthly" : p === "setup_cents" ? "setup" : p));
    const list = rest.indexOf("includes");
    return [a === "modules" ? "addon_prices" : a === "services" ? "service_prices" : a, ...(list === -1 ? rest : rest.slice(0, list + 1))];
  }
  return out;
}

// The form's text becomes an AgencyOffer, then offerSchema checks it. Rows the person left blank are dropped.
export const offerFormSchema: z.ZodType<AgencyOffer, OfferFormValues> = formShape.transform((form, ctx) => {
  let failed = false;
  const fail = (message: string, path: Path) => {
    failed = true;
    ctx.issues.push({ code: "custom", message, input: form, path });
  };
  const money = (text: string, path: Path): number | null => {
    if (blank(text)) return null;
    const value = typedCents(text);
    if (value === null) fail(MONEY_MESSAGE, path);
    return value;
  };
  const wholeNumber = (text: string, path: Path): number => {
    if (/^\d{1,9}$/.test(text.trim())) return Number(text.trim());
    fail("Enter a whole number", path);
    return 0;
  };
  const price = (typed: PriceForm, at: Path): Price => ({ monthly_cents: money(typed.monthly, [...at, "monthly"]), setup_cents: money(typed.setup, [...at, "setup"]) });
  const cap = (text: string, path: Path): number | null => {
    if (blank(text)) return null;
    if (/^\d{1,9}$/.test(text.trim())) return Number(text.trim());
    fail(CAP_MESSAGE, path);
    return null;
  };

  const recommended = form.recommended ?? "";
  if (recommended !== "" && !(PLAN_KEYS as readonly string[]).includes(recommended)) fail("Choose a plan to recommend, or none", ["recommended"]);
  const kept: Kept = { starter: { groups: [], lines: [] }, growth: { groups: [], lines: [] }, complete: { groups: [], lines: [] } };
  const plans = {} as Record<PlanKey, OfferPlan>;
  for (const key of PLAN_KEYS) {
    const typed = form.plans[key];
    const at: Path = ["plans", key];
    const plan: OfferPlan = {
      name: typed.name.trim(),
      monthly_cents: money(typed.monthly, [...at, "monthly"]),
      setup_cents: money(typed.setup, [...at, "setup"]),
      usage: typed.usage.trim(),
      term: typed.term.trim(),
      groups: [],
      ...(recommended === key && { recommended: true as const }),
      // offerSchema checks the keys and the tier.
      includes: typed.includes as ModuleKey[],
      ai_tier: typed.ai_tier === "" ? null : (typed.ai_tier as AiTier),
    };
    typed.groups.forEach((group, g) => {
      // F3: a line is blank when its title, what, why and price are blank; its module is ignored.
      const filled = group.lines.flatMap((line, l) => (blank(line.title) && blank(line.what) && blank(line.why) && blank(line.monthly) ? [] : [{ line, l }]));
      if (blank(group.title) && filled.length === 0) return;
      if (blank(group.title)) fail("Name this group or clear its lines", [...at, "groups", g, "title"]);
      const lines: OfferLine[] = filled.map(({ line, l }) => {
        const lineAt: Path = [...at, "groups", g, "lines", l];
        for (const field of ["title", "what", "why", "monthly"] as const) if (blank(line[field])) fail("Fill this in or clear the line", [...lineAt, field]);
        const lineModule = (MODULE_KEYS as readonly string[]).includes(line.module) ? (line.module as ModuleKey) : null;
        if (lineModule === null) fail("Choose a module", [...lineAt, "module"]);
        const price = blank(line.monthly) ? 0 : (money(line.monthly, [...lineAt, "monthly"]) ?? 0);
        // PG1, Decision 3: only lines on live modules are priced.
        if (lineModule !== null && price > 0 && !isLive(MODULES, [lineModule])) {
          fail("Lines on modules that are not live are hidden from proposals; set this price to 0.", [...lineAt, "monthly"]);
        }
        return { module: lineModule ?? "crm", title: line.title.trim(), what: line.what.trim(), why: line.why.trim(), monthly_cents: price };
      });
      kept[key].groups.push(g);
      kept[key].lines.push(filled.map(({ l }) => l));
      plan.groups.push({ title: group.title.trim(), lines });
    });
    plans[key] = plan;
  }

  const faq: FaqEntry[] = [];
  const faqKept: number[] = [];
  form.faq.forEach((entry, i) => {
    const question = entry.question.trim();
    const answer = entry.answer.trim();
    if (question === "" && answer === "") return;
    if (question === "") fail("Fill this in or clear the question", ["faq", i, "question"]);
    if (answer === "") fail("Fill this in or clear the question", ["faq", i, "answer"]);
    faq.push({ question, answer });
    faqKept.push(i);
  });

  // A key typed blank is kept as a blank price, so it wins over the default (offerSetup).
  const modules: AgencyOffer["addons"]["modules"] = {};
  for (const [key, typed] of Object.entries(form.addon_prices)) {
    if ((MODULE_KEYS as readonly string[]).includes(key)) modules[key as ModuleKey] = price(typed, ["addon_prices", key]);
    else fail("Choose a module", ["addon_prices", key]);
  }
  const services = Object.fromEntries(SERVICE_KEYS.map((key) => [key, price(form.service_prices[key], ["service_prices", key])])) as AgencyOffer["addons"]["services"];
  const ai = Object.fromEntries(
    AI_TIERS.map((key) => {
      const typed = form.ai[key];
      const caps = Object.fromEntries(USAGE_METRIC_KEYS.map((metric) => [metric, cap(typed.caps[metric], ["ai", key, "caps", metric])]));
      return [key, { name: typed.name.trim(), monthly_cents: money(typed.monthly, ["ai", key, "monthly"]), includes: typed.includes as ModuleKey[], caps }];
    }),
  ) as AgencyOffer["addons"]["ai"];

  const discount = toCents(form.annual_discount);
  if (discount === null) fail(DISCOUNT_MESSAGE, ["annual_discount"]);
  const offer: AgencyOffer = {
    plans,
    annual_discount_bp: discount ?? 0,
    guarantee: { answer_rate_pct: wholeNumber(form.answer_rate, ["answer_rate"]), text_share_pct: wholeNumber(form.text_share, ["text_share"]), text_seconds: wholeNumber(form.text_seconds, ["text_seconds"]) },
    terms: {
      pilot_days: wholeNumber(form.pilot_days, ["pilot_days"]),
      onboarding_days: wholeNumber(form.onboarding_days, ["onboarding_days"]),
      validity_days: wholeNumber(form.validity_days, ["validity_days"]),
      booking_url: form.booking_url.trim(),
      reply_email: form.reply_email.trim(),
      demo_url: form.demo_url.trim(),
    },
    faq,
    addons: { modules, ai, services },
  };
  if (failed) return z.NEVER;

  const checked = offerSchema.safeParse(offer);
  if (checked.success) return checked.data;
  for (const issue of checked.error.issues) ctx.issues.push({ code: "custom", message: issue.message, input: form, path: formPath(issue.path, kept, faqKept) });
  return z.NEVER;
});

// FR72 (plans spec §5.3): each plan's launch price, setup fee for the ready-pack business types, usage and term, with one line on the
// CRM priced at the plan's fee (the lines add up to the fee, PG1), and what it includes from DEFAULT_SETUP. Nothing seeded names a planned
// module, so no proposal sells one as live.
const defaultPlan = (key: PlanKey, name: string, setup_cents: number, usage: string): OfferPlan => {
  const { monthly_cents, includes, ai_tier } = DEFAULT_SETUP.plans[key];
  const line: OfferLine = {
    module: "crm",
    title: "Your CRM, set up for your business type",
    what: "Contacts and pipelines built from your industry pack, kept up to date by us.", // PL5: only what is live; automations join when the engine ships
    why: "Every lead and job in one place, without setting it up yourself.",
    monthly_cents: monthly_cents ?? 0, // always set in DEFAULT_SETUP
  };
  const term = "Month-to-month, 30 days' notice. Annual prepay: 2 months free; setup is not discounted.";
  return { name, monthly_cents, setup_cents, usage, term, groups: [{ title: "Your platform", lines: [line] }], includes, ai_tier };
};

export const DEFAULT_OFFER: AgencyOffer = {
  plans: {
    starter: defaultPlan("starter", "Starter", 49_700, "1.5 hours of changes a month. Support by the next business day."),
    growth: defaultPlan("growth", "Growth", 149_700, "3 hours of changes a month. Support by the next business day."),
    complete: defaultPlan("complete", "Complete", 299_700, "6 hours of done-for-you changes a month. Same-day support."),
  },
  annual_discount_bp: 1667, // Decision 8: two months free
  guarantee: { answer_rate_pct: 98, text_share_pct: 95, text_seconds: 60 }, // Decision 7
  terms: { pilot_days: 14, onboarding_days: 7, validity_days: 30, booking_url: "", reply_email: "", demo_url: "" }, // Decision 5
  faq: [],
  addons: {
    modules: DEFAULT_SETUP.addon_prices,
    ai: DEFAULT_SETUP.ai,
    services: { connection: { monthly_cents: 9_700, setup_cents: 49_700 }, gated_connection: { monthly_cents: 19_700, setup_cents: null }, content_service: { monthly_cents: 49_700, setup_cents: 19_700 } },
  },
};

// Decision 1: Starter and the Option A plan both have a monthly fee and a setup fee. (The line sum is already held by offerSchema.)
export function offerReady(offer: AgencyOffer | null, optionA: "growth" | "complete"): boolean {
  return offer !== null && [offer.plans.starter, offer.plans[optionA]].every((plan) => plan.monthly_cents !== null && plan.setup_cents !== null);
}

// A save check, run at save time only so an old row always reads (plans spec §5.2): a line on a live module must be on a module the plan
// includes, or one its AI tier includes. One entry per such line.
export function offerSaveProblems(offer: AgencyOffer, registry: ModuleRegistry): { path: (string | number)[]; message: string }[] {
  const setup = offerSetup(offer);
  return PLAN_KEYS.flatMap((key) => {
    const { includes, ai_tier } = setup.plans[key];
    const covered = new Set([...includes, ...(ai_tier === null ? [] : setup.ai[ai_tier].includes)]);
    return offer.plans[key].groups
      .flatMap((group) => group.lines)
      .filter((line) => isLive(registry, [line.module]) && !isCore(line.module) && !covered.has(line.module))
      .map((line) => ({
        path: ["plans", key, "includes"],
        message: `This plan has a line on ${registry[line.module].name} but does not include it. Tick it under What this plan includes, or remove the line.`,
      }));
  });
}

// A save check beside it: an AI module (one an AI tier includes) comes with the tier, so it may have a setup fee as an add-on but no monthly
// price of its own. One entry per such price, at the form field that holds it.
export function addonPriceProblems(offer: AgencyOffer): { path: (string | number)[]; message: string }[] {
  const { ai, addon_prices } = offerSetup(offer); // the merged prices, so a seeded default (white_label $49) counts when the save omits the key
  const inTier = new Set(AI_TIERS.flatMap((tier) => ai[tier].includes));
  return MODULE_KEYS.filter((key) => inTier.has(key) && (addon_prices[key]?.monthly_cents ?? null) !== null).map((key) => ({
    path: ["addon_prices", key, "monthly"],
    message: "This comes with an AI tier, not on its own. Clear its monthly price; its setup fee can stay.",
  }));
}

// A save check beside it: two tiers with one name cannot be told apart in a select or on a client's Plan tab. Names compare trimmed and without
// case, and a name left out reads as its default. At save time only, so a stored row with twin names still reads (plans spec §5.2).
export function tierNameProblems(offer: AgencyOffer): { path: (string | number)[]; message: string }[] {
  const [first, second] = AI_TIERS.map((key) => (offer.addons.ai[key]?.name ?? DEFAULT_SETUP.ai[key].name).trim().toLowerCase());
  return first === second ? [{ path: ["ai", "unlimited", "name"], message: "Give each tier its own name." }] : [];
}

const dollarsOrBlank = (value: number | null): string => (value === null ? "" : centsToText(value));
const priceForm = (p: Price): PriceForm => ({ monthly: dollarsOrBlank(p.monthly_cents), setup: dollarsOrBlank(p.setup_cents) });
// The form shows the saved offer laid over the defaults (offerSetup), so a row saved before plans and entitlements shows them.
export function toOfferForm(offer: AgencyOffer): OfferFormValues {
  const setup = offerSetup(offer);
  const plan = (key: PlanKey) => {
    const p = offer.plans[key];
    return {
      name: p.name,
      monthly: dollarsOrBlank(p.monthly_cents),
      setup: dollarsOrBlank(p.setup_cents),
      usage: p.usage,
      term: p.term,
      groups: p.groups.map((g) => ({ title: g.title, lines: g.lines.map((l) => ({ module: l.module, title: l.title, what: l.what, why: l.why, monthly: centsToText(l.monthly_cents) })) })),
      includes: [...setup.plans[key].includes],
      ai_tier: setup.plans[key].ai_tier ?? "",
    };
  };
  const tier = (key: AiTier) => {
    const t = setup.ai[key];
    const caps = Object.fromEntries(USAGE_METRIC_KEYS.map((metric) => [metric, t.caps[metric] === null ? "" : String(t.caps[metric])])) as Record<UsageMetric, string>;
    return { name: t.name, monthly: dollarsOrBlank(t.monthly_cents), includes: [...t.includes], caps };
  };
  return {
    plans: { starter: plan("starter"), growth: plan("growth"), complete: plan("complete") },
    annual_discount: centsToText(offer.annual_discount_bp), // basis points are hundredths of a percent, as cents are of a dollar
    answer_rate: String(offer.guarantee.answer_rate_pct),
    text_share: String(offer.guarantee.text_share_pct),
    text_seconds: String(offer.guarantee.text_seconds),
    pilot_days: String(offer.terms.pilot_days),
    onboarding_days: String(offer.terms.onboarding_days),
    validity_days: String(offer.terms.validity_days),
    booking_url: offer.terms.booking_url,
    reply_email: offer.terms.reply_email,
    demo_url: offer.terms.demo_url,
    faq: offer.faq.map((e) => ({ question: e.question, answer: e.answer })),
    recommended: PLAN_KEYS.find((key) => offer.plans[key].recommended) ?? "",
    addon_prices: Object.fromEntries(Object.entries(setup.addon_prices).flatMap(([key, p]) => (p ? [[key, priceForm(p)]] : []))),
    // Services are not part of offerSetup; a missing one shows its launch price too.
    service_prices: Object.fromEntries(
      SERVICE_KEYS.map((key) => [key, priceForm(offer.addons.services[key] ?? DEFAULT_OFFER.addons.services[key] ?? { monthly_cents: null, setup_cents: null })]),
    ) as Record<ServiceKey, PriceForm>,
    ai: { growth: tier("growth"), unlimited: tier("unlimited") },
  };
}
