// Task AR-3b (ai-readiness-spec.md revision 2.1, §7, §8.2, §8.4, §9, §10.1): page 2's readiness part, made by code from the owner's
// answers with no model and no database. The five areas' rules and plain-word levels (counts and words, never a score or a prediction);
// each ticked task's build time and window; the plan's order, caps and overflow lines, the Start here marks and the texting mark; and,
// only when a reviewer switched them on (PG5b), the hours and money back, each an assumption that keeps its formula and cites no source.
// Pure: AR-4a places the part in buildAuditReport and walks it in auditFactsCheck. Every sentence passes readinessWordProblems
// (tests/unit/business-audit/readiness-build.test.ts).
import { plural } from "@/lib/format";
import { type Labelled, pct, showValue, usd } from "@/lib/proposals/figure";
import type { Cite } from "@/lib/proposals/figures";
import { isLive, MODULES, type ModuleRegistry } from "@/lib/proposals/modules";
import {
  type BusinessType,
  type InterviewAnswers,
  type PartKey,
  PARTS,
  REFS,
  type RefKey,
  ROLES,
  type RoleKey,
  TASK_KEYS,
  TASKS,
  type TaskKey,
} from "./readiness-registry";
import {
  READINESS_BUILD_WEEKS as WEEKS,
  READINESS_PLAN_CAP,
  READINESS_QUICK_WINS,
  READINESS_SETUP_CAP,
  READINESS_SHARE_HIGH as HIGH,
  READINESS_SHARE_LOW as LOW,
  READINESS_WINDOW_WEEKS,
} from "./thresholds";

export type Outcome = "pass" | "fail" | "not_known" | "not_applicable";
export type RuleKey = "W1" | "C1" | "C3" | "K1" | "K2" | "K3" | "R1" | "R2" | "R3" | "R4" | "M1" | "M2" | "M3" | "M4";
export type AreaKey = "work" | "contact" | "tools" | "records" | "team";
export type Level = "ready" | "after_setup" | "groundwork";
export type WindowKey = "first_30" | "days_31_60" | "days_61_90" | "after_90";

/** §7's fix sentences, word for word. K2 has two: a processor we build a connection for, and another or none. */
export const RULE_FIXES = {
  W1: "Your task hours add up to more than your total office hours. We check them with you at kickoff; the plan uses your total.",
  C1: "Calls ring a personal phone. We forward them to, or move them onto, a business number first.",
  C3: "Texting registration needs a privacy policy on your site.",
  K1: "We bring your customer details into one place first.",
  K2: "Your card processor needs a connection we build for you.",
  K2_none: "Card payments need a processor we connect to.",
  K3: "Bookkeeping work needs your books in accounting software we connect to.",
  R1: "We check how to export your customer list first.",
  R2: "Win-back emails go only to customers who agreed to marketing. We sort that list first.",
  R3: "Your services and prices written down, so every answer comes from your own facts.",
  R4: "Review requests need your Google review link.",
  M1: "We set where handed-over calls and messages go: a call-back task and an alert for you.",
  M2: "A named person approves every payment and every entry in your books.",
  M3: "Your accountant or bookkeeper checks the setup before it runs.",
  M4: "Two hours with you to set up and test.",
} as const;

/** The fixed sentences the builder places (§9.2-§9.4, §10.1, §8.4). The formula line names no study (I1). */
export const READINESS_WORDS = {
  windows: { first_30: "First 30 days", days_31_60: "Days 31–60", days_61_90: "Days 61–90", after_90: "After 90 days" },
  groundwork: "Once the groundwork is done",
  no_quick_win: "No quick win yet: start with the setup above.",
  texting: "* Texts start once the carriers approve your registration, which can take several weeks.",
  books: "A person approves every payment and every entry in your books. We give no accounting or tax advice; your accountant checks the setup.",
  formula: `Your hours a week × 52 ÷ 12 × our assumed share of ${pct(LOW)} to ${pct(HIGH)}, × your wage (or the national median wage for the closest job, BLS, May 2025); by day 90, once texting is approved; our build estimates.`,
} as const;

const AREAS: Readonly<Record<AreaKey, string>> = {
  work: "Your team's work", contact: "Customer contact", tools: "Your tools", records: "Your customer records", team: "Your team",
};
const LEVELS: Readonly<Record<Level, string>> = { ready: "Ready", after_setup: "Ready after setup", groundwork: "Groundwork first" };

type Seen = Exclude<Outcome, "not_applicable">;
type Facts = { a: InterviewAnswers; ticked: readonly TaskKey[]; gaps: readonly string[] };
const weekly = (a: InterviewAnswers, t: TaskKey): number => a[`hours_${t}`] ?? 0;
// A choice passes when it is one of `passes`; "not sure" or no answer is not known yet, which holds its area at Ready after setup at best.
const by = (value: string | undefined, ...passes: string[]): Seen =>
  value === undefined || value === "not_sure" ? "not_known" : passes.includes(value) ? "pass" : "fail";

// §7: each rule's area, whether it blocks, when it applies (one of `tasks` ticked; `texts`: a ticked task texts customers; else always)
// and when it passes. A failed blocker guards its own `tasks`.
type Rule = { area: AreaKey; blocker?: true; tasks?: readonly TaskKey[]; texts?: true; check: (f: Facts) => Seen; fix?: (a: InterviewAnswers) => string };
const RULES: Readonly<Record<RuleKey, Rule>> = {
  W1: {
    area: "work",
    check: ({ a, ticked }) =>
      a.office_hours_week === undefined || ticked.some((t) => a[`hours_${t}`] === undefined) ? "not_known"
      : ticked.reduce((sum, t) => sum + weekly(a, t), 0) <= a.office_hours_week ? "pass" : "fail",
  },
  C1: { area: "contact", check: ({ a }) => by(a.business_line, "business_number", "both") },
  C3: { area: "contact", texts: true, check: ({ gaps }) => (gaps.includes("no_privacy_policy") ? "fail" : "pass") },
  K1: { area: "tools", check: ({ a }) => by(a.customer_records, "software", "spreadsheet") },
  K2: {
    area: "tools", tasks: ["billing"], check: ({ a }) => by(a.card_payments, "stripe", "authorize_net"),
    fix: (a) => (a.card_payments === "another" || a.card_payments === "none" ? RULE_FIXES.K2_none : RULE_FIXES.K2),
  },
  K3: { area: "tools", blocker: true, tasks: ["bookkeeping", "money_reports"], check: ({ a }) => by(a.accounting, "quickbooks_online", "xero") },
  R1: { area: "records", check: ({ a }) => by(a.list_export, "yes") },
  R2: { area: "records", tasks: ["repeat"], check: ({ a }) => by(a.marketing_consent, "yes") },
  R3: { area: "records", tasks: ["answering", "messages"], check: ({ a }) => by(a.price_list, "yes") },
  R4: { area: "records", tasks: ["reviews"], check: ({ a, gaps }) => (gaps.includes("profile_not_found") ? "fail" : by(a.review_link, "yes")) },
  M1: { area: "team", tasks: ["answering", "call_backs", "messages", "new_leads"], check: ({ a }) => by(a.handover_person, "yes") },
  M2: { area: "team", blocker: true, tasks: ["bookkeeping", "residents"], check: ({ a }) => by(a.approver, "owner", "office_manager", "bookkeeper") },
  M3: { area: "team", blocker: true, tasks: ["bookkeeping", "money_reports"], check: ({ a }) => by(a.accountant, "yes") },
  M4: { area: "team", check: ({ a }) => by(a.kickoff, "yes") },
};

/** §8.3: a part counts as built when its entry carries evidence; B1 exactly when MODULES.ai_agents is live (never a second flag). */
export const partBuilt = (part: PartKey, modules: ModuleRegistry = MODULES): boolean =>
  part === "B1" ? isLive(modules, ["ai_agents"]) : PARTS[part].evidence !== undefined;

type PartUse = (typeof REFS)[RefKey]["parts"][number];
// A part this business needs: for its type, a channel it chose (question 6) or its card processor (question 9).
const needed = (u: PartUse, a: InterviewAnswers, type: BusinessType | null): boolean =>
  (u.types === undefined || (type !== null && u.types.includes(type))) &&
  (u.channel === undefined || (a.message_channels ?? []).includes(u.channel)) &&
  (u.cards === undefined || (a.card_payments !== undefined && u.cards.includes(a.card_payments)));
const custom = (r: RefKey, type: BusinessType | null): boolean => REFS[r].tier === "H" || (type !== null && (REFS[r].h_for?.includes(type) ?? false));

export type Build = { weeks: readonly [number, number]; outside_approval: boolean };
/**
 * §9.2: a task's build weeks [lower, upper]. With no unbuilt part: 2 when all its workflows come from templates, 4 with any custom build.
 * Otherwise the longest chain of its unbuilt parts (by upper weeks; a part with `after` adds its unbuilt predecessor's), plus 2 weeks of
 * this business's setup, never below 4. `outside_approval`: an unbuilt part waits on someone else's review (B5, B11, B18).
 */
export function taskBuild(task: TaskKey, a: InterviewAnswers, type: BusinessType | null, modules: ModuleRegistry = MODULES): Build {
  const refs = TASKS[task].refs;
  const unbuilt = [...new Set(refs.flatMap((r) => REFS[r].parts.filter((u) => needed(u, a, type)).map((u) => u.part)))].filter((p) => !partBuilt(p, modules));
  if (unbuilt.length === 0) {
    const w = refs.some((r) => custom(r, type)) ? WEEKS.custom : WEEKS.template;
    return { weeks: [w, w], outside_approval: false };
  }
  const chain = (p: PartKey): [number, number] => {
    const [lo, hi] = PARTS[p].weeks;
    const after = PARTS[p].after;
    if (after === undefined || !unbuilt.includes(after)) return [lo, hi];
    const [alo, ahi] = chain(after);
    return [lo + alo, hi + ahi];
  };
  const [lo, hi] = unbuilt.map(chain).reduce((longest, c) => (c[1] > longest[1] ? c : longest));
  return {
    weeks: [Math.max(lo + WEEKS.setup, WEEKS.least_with_parts), Math.max(hi + WEEKS.setup, WEEKS.least_with_parts)],
    outside_approval: unbuilt.some((p) => PARTS[p].outside_approval === true),
  };
}

/** §9.2: the window of a task by its upper build weeks. */
export const windowOf = (upper: number): WindowKey => {
  const [first, second, third] = READINESS_WINDOW_WEEKS;
  return upper <= first ? "first_30" : upper <= second ? "days_31_60" : upper <= third ? "days_61_90" : "after_90";
};

export type PlanLine = {
  task: TaskKey;
  label: string;
  role: string;
  refs: string[]; // the workflows' owner-facing names
  weeks: readonly [number, number];
  build: string; // "about 2 weeks", "about 5–7 weeks plus the outside approval"
  texts: boolean; // the texting mark
  outside_approval: boolean;
  start_here: boolean;
  hours: { low: Labelled; high: Labelled } | null; // only when shown, and only for a task dated inside 90 days
};
export type ReadinessPart = {
  told_on: string;
  business_type: BusinessType | null;
  shown: boolean;
  tile: { ready: number; after_setup: number; groundwork: number; text: string };
  areas: { key: AreaKey; name: string; level: Level; word: string; rules: { rule: RuleKey; outcome: Outcome }[] }[];
  before_we_start: { fixes: string[]; more: string | null };
  windows: { key: WindowKey; heading: string; lines: PlanLine[] }[];
  groundwork: { heading: string; fixes: string[]; lines: PlanLine[] };
  more_tasks: string | null;
  no_quick_win: string | null;
  texting_note: string | null;
  books_note: string | null;
  dated: { count: number; text: string };
  // only when shown
  hours: { low: Labelled; high: Labelled; tile: string; text: string } | null;
  money: { low: Labelled; high: Labelled; rates: { job: string | null; rate: Labelled }[]; text: string } | null;
  formula: string | null;
  // always: the owner's own figures, for the proposal's prefill (§10.1, §10.3); never printed on page 2 when the switch is off
  staff_hours_month: Labelled | null;
  wage_cents: Labelled | null;
  sources: number[];
};
export type ReadinessInput = {
  answers: InterviewAnswers; // parsed with answersReadSchema
  business_type: BusinessType | null;
  told_on: string; // the day the interview was finished, in words
  shown: boolean; // the reviewer's switch, Show hours and money back (Assumption)
  open_gaps: readonly string[]; // the audit's open gap keys (C3 reads no_privacy_policy, R4 profile_not_found)
  modules?: ModuleRegistry;
  cite: Cite;
};

// Calls answered and leads won first (I5) [A].
const CONTACT: readonly TaskKey[] = ["answering", "call_backs", "messages", "new_leads", "quotes"];
const PLACES = ["first_30", "days_31_60", "days_61_90", "after_90", "groundwork"] as const;
type Place = (typeof PLACES)[number];
// Frozen hours keep two decimals; the page shows whole hours and money to $10 [A]. `+ 0` turns -0 into 0.
const round2 = (n: number): number => Math.round(n * 100) / 100 + 0;
const to10 = (cents: number): number => Math.round(cents / 1000) * 1000 + 0;
const weeksWords = ([lo, hi]: readonly [number, number]): string => `about ${lo === hi ? lo : `${lo}–${hi}`} weeks`;
const roleOf = (t: TaskKey): RoleKey => REFS[TASKS[t].refs[0]!].role;
// One entry naming the jobs used (M2). README §6 computed the Billing Clerk's hourly median from the yearly one; the rest are BLS's own.
const BLS = { name: "BLS Occupational Outlook Handbook, median pay, May 2025", url: "https://www.bls.gov/ooh/", date: "May 2025" };
const BLS_COMPUTED: Partial<Record<RoleKey, string>> = { billing_clerk: "$48,500 a year ÷ 2,080 hours" };
// Sorts by a list of numbers, the first that differs deciding; ties keep the table's order (the sort is stable).
const byKeys = (key: (t: TaskKey) => number[]) => (x: TaskKey, y: TaskKey): number => {
  const ky = key(y);
  return key(x).reduce((d, v, i) => d || v - ky[i]!, 0);
};

/** Page 2's readiness part from a finished interview (§7-§9). Hours and money exist only when `shown`. */
export function buildReadiness(input: ReadinessInput): ReadinessPart {
  const { answers: a, business_type: type, shown, cite } = input;
  const modules = input.modules ?? MODULES;
  const ticked = TASK_KEYS.filter((t) => a.tasks?.includes(t));

  // §7: the rules, each area's level and the tile
  const results = (Object.keys(RULES) as RuleKey[]).map((rule) => {
    const r = RULES[rule];
    const applies = (r.tasks === undefined || r.tasks.some((t) => ticked.includes(t))) && (r.texts === undefined || ticked.some((t) => TASKS[t].texts));
    const outcome: Outcome = applies ? r.check({ a, ticked, gaps: input.open_gaps }) : "not_applicable";
    return { rule, ...r, outcome, fixed: r.fix?.(a) ?? RULE_FIXES[rule] };
  });
  const areas = (Object.keys(AREAS) as AreaKey[]).map((key) => {
    const mine = results.filter((r) => r.area === key);
    const level: Level = mine.some((r) => r.blocker && r.outcome === "fail") ? "groundwork"
      : mine.some((r) => r.outcome === "fail" || r.outcome === "not_known") ? "after_setup" : "ready";
    return { key, name: AREAS[key], level, word: LEVELS[level], rules: mine.map(({ rule, outcome }) => ({ rule, outcome })) };
  });
  const count = (l: Level) => areas.filter((x) => x.level === l).length;
  const setup = results.filter((r) => !r.blocker && r.outcome === "fail").map((r) => r.fixed);
  const blockers = results.filter((r) => r.blocker && r.outcome === "fail");
  const guarded = new Set(blockers.flatMap((r) => (r.tasks ?? []).filter((t) => ticked.includes(t))));

  // §9.2, §9.3: each task's place, the plan's order and its cap
  const builds = new Map(ticked.map((t) => [t, taskBuild(t, a, type, modules)]));
  const place = (t: TaskKey): Place => (guarded.has(t) ? "groundwork" : windowOf(builds.get(t)!.weeks[1]));
  const goal = a.goal;
  // ponytail: the owner's weekly hours order the tasks; the shown high end is those hours times one factor, so it orders the same
  const rank = (t: TaskKey) => [CONTACT.includes(t) ? 0 : 1, goal !== undefined && TASKS[t].goals.includes(goal) ? 0 : 1, -weekly(a, t)];
  const plan = [...ticked].sort(byKeys((t) => [PLACES.indexOf(place(t)), ...rank(t)]));
  const printed = plan.slice(0, READINESS_PLAN_CAP);

  // §9.4: Start here on up to 3 printed lines in the first 30 days whose workflows all come from templates; the owner's first task (else
  // the ticked task with the most hours) comes first, then the plan's order
  const first = a.first_task ?? [...ticked].sort(byKeys((t) => [-weekly(a, t)]))[0];
  const quick = printed
    .filter((t) => place(t) === "first_30" && !TASKS[t].refs.some((r) => custom(r, type)))
    .sort(byKeys((t) => [t === first ? 0 : 1, ...rank(t)]))
    .slice(0, READINESS_QUICK_WINS);

  // §8.2: hours back, counting only tasks dated inside 90 days and not behind a failed blocker; task hours over the total office hours are
  // scaled to it (M6), so the lines add up to the total
  const office = a.office_hours_week;
  const total = ticked.reduce((sum, t) => sum + weekly(a, t), 0);
  const scale = office !== undefined && total > office ? { office, total } : null;
  const month = (h: number): number => ((scale ? (h * scale.office) / scale.total : h) * 52) / 12;
  const back = (h: number, share: number): Labelled => ({
    value: round2(month(h) * share),
    unit: "hours",
    kind: "assumption",
    formula: `${showValue({ value: h, unit: "hours" })} a week${scale ? ` × ${scale.office} ÷ ${scale.total}` : ""} × 52 ÷ 12 × ${pct(share)}`,
  });
  const dated = ticked.filter((t) => place(t) !== "after_90" && place(t) !== "groundwork");
  const datedWeekly = dated.reduce((sum, t) => sum + weekly(a, t), 0);
  const estimate = shown && dated.length > 0;

  const sources = [cite({ name: `What you told us on our call, ${input.told_on}`, url: null, date: input.told_on, kind: "what you told us" })];
  const wage = a.wage === undefined ? null : Math.round(a.wage * 100);
  let hours: ReadinessPart["hours"] = null;
  let money: ReadinessPart["money"] = null;
  if (estimate) {
    const low = back(datedWeekly, LOW);
    const high = back(datedWeekly, HIGH);
    const [lo, hi] = [Math.round(low.value), Math.round(high.value)];
    hours = {
      low, high,
      tile: `By day 90: about ${lo}–${hi} hours a month back (Assumption)`,
      text: `By day 90, about ${lo} to ${hi} hours a month of this work could run without you (Assumption).`,
    };
    // §8.4: Σ over the counted tasks of hours back × the rate: the owner's wage (their figure), else the BLS median for the task's job
    const rate = (t: TaskKey): number => wage ?? ROLES[roleOf(t)].bls.cents;
    const terms = wage !== null ? [`${showValue({ value: month(datedWeekly), unit: "hours" })} × ${usd(wage)}`]
      : dated.map((t) => `${showValue({ value: month(weekly(a, t)), unit: "hours" })} × ${usd(rate(t))}`);
    const worth = (share: number): Labelled => ({
      value: Math.round(dated.reduce((sum, t) => sum + month(weekly(a, t)) * rate(t), 0) * share) + 0,
      unit: "money",
      kind: "assumption",
      formula: `(${terms.join(" + ")}) × ${pct(share)}`,
    });
    let rates: { job: string | null; rate: Labelled }[];
    if (wage !== null) rates = [{ job: null, rate: { value: wage, unit: "money", kind: "business" } }];
    else {
      const roles = [...new Set(dated.map(roleOf))];
      const source = cite({ name: `${BLS.name}: ${roles.map((r) => ROLES[r].bls.job).join("; ")}`, url: BLS.url, date: BLS.date, kind: "sourced" });
      sources.push(source);
      rates = roles.map((r) => {
        const computed = BLS_COMPUTED[r];
        const value = ROLES[r].bls.cents;
        return { job: ROLES[r].bls.job, rate: computed ? { value, unit: "money", kind: "computed", formula: computed, source } : { value, unit: "money", kind: "sourced", source } };
      });
    }
    const [mLow, mHigh] = [worth(LOW), worth(HIGH)];
    money = {
      low: mLow, high: mHigh, rates,
      text: `That time is worth about ${usd(to10(mLow.value))} to ${usd(to10(mHigh.value))} a month at ${wage !== null ? `your ${usd(wage)} an hour` : "the national median wage for each job"}.`,
    };
  }

  const line = (t: TaskKey): PlanLine => {
    const b = builds.get(t)!;
    return {
      task: t,
      label: TASKS[t].label,
      role: ROLES[roleOf(t)].name,
      refs: TASKS[t].refs.map((r) => REFS[r].name),
      weeks: b.weeks,
      build: `${weeksWords(b.weeks)}${b.outside_approval ? " plus the outside approval" : ""}`,
      texts: TASKS[t].texts,
      outside_approval: b.outside_approval,
      start_here: quick.includes(t),
      hours: estimate && dated.includes(t) ? { low: back(weekly(a, t), LOW), high: back(weekly(a, t), HIGH) } : null,
    };
  };
  const linesIn = (p: Place) => printed.filter((t) => place(t) === p).map(line);
  const tile = { ready: count("ready"), after_setup: count("after_setup"), groundwork: count("groundwork") };
  return {
    told_on: input.told_on,
    business_type: type,
    shown,
    tile: { ...tile, text: `${tile.ready} ready · ${tile.after_setup} after setup · ${tile.groundwork} groundwork first` },
    areas,
    before_we_start: {
      fixes: setup.slice(0, READINESS_SETUP_CAP),
      more: setup.length > READINESS_SETUP_CAP ? `and ${plural(setup.length - READINESS_SETUP_CAP, "more setup step")} we go through with you` : null,
    },
    windows: (["first_30", "days_31_60", "days_61_90", "after_90"] as const).map((key) => ({ key, heading: READINESS_WORDS.windows[key], lines: linesIn(key) })),
    groundwork: { heading: READINESS_WORDS.groundwork, fixes: blockers.map((r) => r.fixed), lines: linesIn("groundwork") },
    more_tasks: plan.length > READINESS_PLAN_CAP ? `and ${plural(plan.length - READINESS_PLAN_CAP, "more task")} we plan with you` : null,
    no_quick_win: quick.length === 0 ? READINESS_WORDS.no_quick_win : null,
    texting_note: printed.some((t) => TASKS[t].texts) ? READINESS_WORDS.texting : null,
    books_note: printed.some((t) => roleOf(t) === "accountant" || roleOf(t) === "finance_agent") ? READINESS_WORDS.books : null,
    dated: { count: dated.length, text: `${plural(dated.length, "task")} dated in your first 90 days` },
    hours,
    money,
    formula: estimate ? READINESS_WORDS.formula : null,
    staff_hours_month: office === undefined ? null : { value: round2((office * 52) / 12), unit: "hours", kind: "business" },
    wage_cents: wage === null ? null : { value: wage, unit: "money", kind: "business" },
    sources,
  };
}
