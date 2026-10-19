"use client";

import { CircleAlert, CircleCheck, Lock, Pencil, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ChangeEvent, type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { OptionCard, recommendedOption } from "@/components/proposal-view";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { useSubmit } from "@/components/use-submit";
import { saveAgencyOffer } from "@/lib/actions/offer";
import { toCents } from "@/lib/money";
import { AI_TIERS, DEFAULT_SETUP, isCore, USAGE_METRIC_KEYS, USAGE_METRICS, type AiTier } from "@/lib/plans/setup";
import { planOption } from "@/lib/proposals/build";
import { typedCents } from "@/lib/proposals/figure";
import { isLive, MODULE_KEYS, MODULES, type ModuleKey, moduleStatusText } from "@/lib/proposals/modules";
import { MAX_FAQ, MAX_GROUPS, MAX_LINES, NO_PROMISES, OFFER_HELP, type OfferFormValues, type OfferPlan, PLAN_KEYS, type PlanKey, SERVICE_KEYS, type ServiceKey, usdExact } from "@/lib/proposals/offer";
import { addDays } from "@/lib/time";
import { type ExtraSection, firstSection, type OfferSection, sectionOf } from "@/lib/proposals/offer-sections";

type Values = OfferFormValues;
type Plan = Values["plans"][PlanKey];
type Group = Plan["groups"][number];
type Line = Group["lines"][number];
type Faq = Values["faq"][number];

const PLAN_NAMES: Record<PlanKey, string> = { starter: "Starter", growth: "Growth", complete: "Complete" };
// the other parts' names, on their rows and as their editors' legends
const EXTRA_TITLES: Record<ExtraSection, string> = {
  addons: "Add-ons",
  ai: "AI add-on",
  services: "Services",
  annual: "Annual prepay",
  guarantee: "Guarantee",
  terms: "Terms",
  proof: "Proof",
  faq: "Approved answers",
};
const MONEY_HINT = "Dollars, for example 497 or 497.50";

const SERVICE_LABELS: Record<ServiceKey, string> = {
  connection: "Outside software connection, each system",
  gated_connection: "Connection to a gated system",
  content_service: "Content done for you",
};
// The modules a plan or an AI tier can include (every one but the core), and the core ones, in registry order.
const OPTIONAL_MODULES = MODULE_KEYS.filter((key) => !isCore(key));
const CORE_MODULES = MODULE_KEYS.filter(isCore);
// A module's name, with "(Coming soon)" when it is not live yet.
const withSoon = (key: ModuleKey): string => (MODULES[key].status === "planned" ? `${MODULES[key].name} (Coming soon)` : MODULES[key].name);
// Ticks or unticks `key` in a list of the draft, keeping it sorted like the defaults.
function toggle(list: string[], key: string, on: boolean) {
  const at = list.indexOf(key);
  if (on && at === -1) {
    list.push(key);
    list.sort();
  } else if (!on && at !== -1) list.splice(at, 1);
}
const blankPrice = () => ({ monthly: "", setup: "" });

const blankLine = (): Line => ({ module: "crm", title: "", what: "", why: "", monthly: "" });
const blankGroup = (): Group => ({ title: "", lines: [blankLine()] });
const blankFaq = (): Faq => ({ question: "", answer: "" });
const typedLines = (group: Group): boolean => group.lines.some((line) => [line.title, line.what, line.why, line.monthly].some((text) => text.trim() !== ""));
// The saved rows plus one blank row to fill in, while there is room. Blank rows are left out when the form is saved.
const plusBlank = <T,>(rows: T[], max: number, blank: () => T): T[] => (rows.length < max ? [...rows, blank()] : rows);
function withBlankRows(values: Values): Values {
  const plan = (p: Plan): Plan => ({ ...p, groups: plusBlank(p.groups.map((g) => ({ ...g, lines: plusBlank(g.lines, MAX_LINES, blankLine) })), MAX_GROUPS, blankGroup) });
  return { ...values, plans: { starter: plan(values.plans.starter), growth: plan(values.plans.growth), complete: plan(values.plans.complete) }, faq: plusBlank(values.faq, MAX_FAQ, blankFaq) };
}

// The same reading as the server's (a leading $, thousands commas); a price that does not read counts as 0.
const lineTotal = (plan: Plan): number => plan.groups.reduce((sum, group) => group.lines.reduce((s, line) => s + (typedCents(line.monthly) ?? 0), sum), 0);

// "Lines add up to $1,000.00 of $1,497.00 a month. $497.00 still to place.": the check the save makes (offerSchema), in words, as typed.
export function lineCheck(plan: Plan): string {
  const sum = lineTotal(plan);
  if (plan.monthly.trim() === "") return sum === 0 ? "Lines add up to $0.00. No monthly fee yet." : `Lines add up to ${usdExact(sum)}, but the monthly fee is blank.`;
  const fee = typedCents(plan.monthly);
  if (fee === null) return `Lines add up to ${usdExact(sum)} a month.`;
  const rest = sum === fee ? "They match." : sum < fee ? `${usdExact(fee - sum)} still to place.` : `${usdExact(sum - fee)} over the fee.`;
  return `Lines add up to ${usdExact(sum)} of ${usdExact(fee)} a month. ${rest}`;
}

// The plan as typed, for the preview: read as the save reads it, but a price that does not read counts as 0 and blank rows are left out,
// so the card follows every keystroke. The save still checks everything.
function previewPlan(p: Plan): OfferPlan {
  const typed = (line: Line) => [line.title, line.what, line.why, line.monthly].some((text) => text.trim() !== "");
  return {
    name: p.name.trim(),
    monthly_cents: typedCents(p.monthly),
    setup_cents: typedCents(p.setup),
    usage: p.usage.trim(),
    term: p.term.trim(),
    groups: p.groups.flatMap((group) => {
      const lines = group.lines.filter(typed).map((line) => ({
        module: (MODULE_KEYS as readonly string[]).includes(line.module) ? (line.module as ModuleKey) : "crm",
        title: line.title.trim(),
        what: line.what.trim(),
        why: line.why.trim(),
        monthly_cents: typedCents(line.monthly) ?? 0,
      }));
      return group.title.trim() === "" && lines.length === 0 ? [] : [{ title: group.title.trim(), lines }];
    }),
  };
}
// A whole number as typed, else the saved one.
const wholeOr = (text: string, saved: string): number => Number(/^\d{1,9}$/.test(text.trim()) ? text.trim() : saved) || 0;

// PG1, Decision 3: a line on a module that is not live is hidden from proposals, so it is priced 0.
const moduleHint = (key: string): string | undefined =>
  isLive(MODULES, [key as ModuleKey]) ? undefined : `${moduleStatusText(MODULES[key as ModuleKey])}. Hidden from proposals until then; set its price to 0.`;

// The agency's plans and prices (spec §7). Each field's id is its path in the action's input ("plans.growth.monthly"), so a field error
// lands under the right field. `readOnly` (an admin) shows the saved values in a disabled fieldset, with no blank rows and no Save.
// `today` (YYYY-MM-DD) is the send day the previews assume.
export function OfferForm({ agencyId, values, readOnly, today }: { agencyId: number; values: OfferFormValues; readOnly: boolean; today: string }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [form, setForm] = useState(() => (readOnly ? values : withBlankRows(values)));
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [open, setOpen] = useState<OfferSection | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  // Field errors name groups and lines by position. A removal moves the rows after it up, so the last save's errors on groups and lines
  // (ids holding ".groups.") are hidden until the next save; every other error stays.
  const [rowsMoved, setRowsMoved] = useState(false);
  const rowKeyed = (id: string) => rowsMoved && id.includes(".groups.");
  const fieldIds = Object.keys(fieldErrors);
  // The group whose "Remove group" waits for Yes or No, as "plans.<plan>.groups.<n>".
  const [confirming, setConfirming] = useState<string | null>(null);

  // Each edit works on a copy, so the state is never changed in place.
  function edit(change: (draft: Values) => void) {
    setSaved(false);
    setDirty(true);
    setForm((current) => {
      const draft = structuredClone(current);
      change(draft);
      return draft;
    });
  }
  // Adds or removes a row, puts the change on screen at once, then moves focus to the field or button with the id `focus`.
  function moveRows(change: (draft: Values) => void, focus: string, removed = false) {
    flushSync(() => {
      if (removed) setRowsMoved(true);
      setConfirming(null);
      edit(change);
    });
    document.getElementById(focus)?.focus();
  }
  // Shows or closes a group's "Remove group n?" question, then moves focus to the element with the id `focus`.
  function ask(group: string | null, focus: string) {
    flushSync(() => setConfirming(group));
    document.getElementById(focus)?.focus();
  }
  const field = (id: string, value: string, set: (draft: Values, text: string) => void) => ({
    id,
    value,
    error: rowKeyed(id) ? undefined : fieldErrors[id],
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
      const text = event.target.value;
      edit((draft) => set(draft, text));
    },
  });

  // The name an AI tier shows as it is typed, so the select and the card's legend follow the Display name field.
  const tierName = (tier: AiTier) => form.ai[tier].name.trim() || DEFAULT_SETUP.ai[tier].name;
  // A box for every module a plan or an AI tier can include; `core` also lists the core modules as text. The error of the whole list
  // (id `<id>`) shows under it and is carried by the first box, which is where focus goes after a failed save.
  function moduleChecks(id: string, legend: string, hint: string | null, list: (draft: Values) => string[], selected: string[], core: boolean) {
    const error = fieldErrors[id];
    const describedBy = [error ? `${id}-error` : undefined, hint ? `${id}-hint` : undefined].filter(Boolean).join(" ") || undefined;
    return (
      <fieldset aria-describedby={describedBy} className="flex min-w-0 flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{legend}</legend>
        {hint && <p id={`${id}-hint`} className="meta">{hint}</p>}
        {core && CORE_MODULES.map((key) => <p key={key} className="min-h-6 text-sm">{`${MODULES[key].name}: Always included`}</p>)}
        <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          {OPTIONAL_MODULES.map((key, i) => (
            <label key={key} className="flex min-h-6 items-center gap-2 text-sm">
              <input
                id={`${id}.${key}`}
                type="checkbox"
                checked={selected.includes(key)}
                aria-invalid={i === 0 && error ? true : undefined}
                aria-describedby={i === 0 && error ? `${id}-error` : undefined}
                onChange={(event) => {
                  const on = event.target.checked;
                  edit((draft) => toggle(list(draft), key, on));
                }}
                className="size-4 accent-primary"
              />
              {withSoon(key)}
            </label>
          ))}
        </div>
        <FormError id={`${id}-error`} message={error ?? null} />
      </fieldset>
    );
  }

  // Each plan's line check is shown at once; screen readers hear it from a polite copy that follows about 800 ms after typing stops, so
  // they are not read every keystroke.
  const checks = PLAN_KEYS.map((key) => lineCheck(form.plans[key]));
  const checksText = checks.join("\n");
  const [spoken, setSpoken] = useState(checksText);
  useEffect(() => {
    const timer = setTimeout(() => setSpoken(checksText), 800);
    return () => clearTimeout(timer);
  }, [checksText]);
  const spokenChecks = spoken.split("\n");
  // What every preview shares: the discount (0 when it does not read as 0 to 50%), the onboarding days and the price-valid date.
  const typedDiscount = toCents(form.annual_discount);
  const discountBp = typedDiscount !== null && typedDiscount >= 0 && typedDiscount <= 5000 ? typedDiscount : 0;
  const onboardingDays = wholeOr(form.onboarding_days, values.onboarding_days);
  const validUntil = addDays(today, wholeOr(form.validity_days, values.validity_days));
  const guaranteeLive = isLive(MODULES, ["ai_agents"]) || isLive(MODULES, ["inbox"]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    setRowsMoved(false);
    const result = await submit(async () => {
      const answer = await saveAgencyOffer({ agency_id: agencyId, ...form });
      const first = answer.ok ? null : firstSection(Object.keys(answer.fieldErrors ?? {}));
      if (first) flushSync(() => setOpen(first)); // useSubmit then focuses the first field in error, which is in this part
      return answer;
    });
    if (!result) return;
    setSaved(true);
    setDirty(false);
    router.refresh();
  }

  // Task 98-4a: a summary per plan and one row per other part, each opening its editor under it, one at a time. The editors stay in the
  // page while closed (hidden), so what was typed is kept and Save sends every part at once.
  const opener = (section: OfferSection, name: string) => {
    const shown = open === section;
    return (
      <Button
        type="button"
        variant={shown ? "secondary" : "outline"}
        size="sm"
        aria-expanded={shown}
        aria-controls={`offer-${section}`}
        onClick={() => setOpen(shown ? null : section)}
      >
        {!shown && !readOnly && <Pencil aria-hidden="true" />}
        {shown ? "Close" : readOnly ? "View" : "Edit"}
        <span className="sr-only">{` ${name}`}</span>
      </Button>
    );
  };
  // a part with a field in error says so on its summary, so a closed one is never missed
  const flagged = (section: OfferSection) =>
    fieldIds.some((id) => !rowKeyed(id) && sectionOf(id) === section) && <Chip tone="danger" className="ml-1">Check this</Chip>;
  // the summaries' prices: whole dollars ("$497"), cents only when there are some ("$497.50") (fix round 1, M4)
  const money = (text: string) => {
    const cents = typedCents(text);
    return cents === null ? null : cents % 100 === 0 ? usdExact(cents).replace(/\.00$/, "") : usdExact(cents);
  };
  const summaries: Record<ExtraSection, string> = {
    addons: (() => {
      const priced = OPTIONAL_MODULES.flatMap((key) => {
        const price = form.addon_prices[key];
        const parts = [money(price?.monthly ?? "") && `${money(price!.monthly)} a month`, money(price?.setup ?? "") && `${money(price!.setup)} setup`].filter(Boolean);
        return parts.length > 0 ? [`${MODULES[key].name} ${parts.join(", ")}`] : [];
      });
      return priced.length > 0 ? priced.join(" · ") : "No module sold on its own yet";
    })(),
    ai: AI_TIERS.map((tier) => `${tierName(tier)} ${money(form.ai[tier].monthly) ?? "with no price"}`).join(" · ") + ", each a month per location",
    services: SERVICE_KEYS.map((key) => `${SERVICE_LABELS[key]} ${money(form.service_prices[key].monthly) ? `${money(form.service_prices[key].monthly)} a month` : "with no monthly price"}`).join(" · "),
    annual: form.annual_discount.trim() ? `${form.annual_discount.trim()}% off 12 months of the monthly fee` : "No discount for paying a year up front",
    guarantee: `Calls answered ${form.answer_rate || "?"}% · texts sent in time ${form.text_share || "?"}% within ${form.text_seconds || "?"} seconds`,
    terms: `Pilot ${form.pilot_days || "?"} days · onboarding ${form.onboarding_days || "?"} days · prices valid ${form.validity_days || "?"} days`,
    proof: form.demo_url.trim() ? `Demo workspace: ${form.demo_url.trim()}` : "No demo workspace link yet",
    faq: (() => {
      const asked = form.faq.filter((entry) => entry.question.trim() !== "").length;
      return asked === 0 ? "No questions yet" : asked === 1 ? "1 question" : `${asked} questions`;
    })(),
  };
  // what a proposal with options still needs here (OFFER_HELP.intro: the booking link and the reply email)
  const termsMissing = [!form.booking_url.trim() && "booking link", !form.reply_email.trim() && "reply email"].filter(Boolean).join(" and ");
  const extra = (section: ExtraSection, node: ReactNode) => (
    <li key={section} className="flex min-w-0 flex-col border-t first:border-t-0">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-5 py-3 max-md:px-4 md:grid-cols-[11rem_minmax(0,1fr)_auto]">
        <h3 className="text-sm font-semibold">{EXTRA_TITLES[section]}</h3>
        <p className="meta col-start-1 row-start-2 md:col-start-2 md:row-start-1">
          {summaries[section]}
          {section === "terms" && termsMissing && <Chip tone="warning" className="ml-1.5">{`Needs a ${termsMissing} to send options`}</Chip>}
          {flagged(section)}
        </p>
        <div className="col-start-2 row-span-2 row-start-1 md:col-start-3 md:row-span-1">{opener(section, EXTRA_TITLES[section])}</div>
      </div>
      <div id={`offer-${section}`} hidden={open !== section} className="border-t border-dashed px-5 py-4 max-md:px-4">
        {node}
      </div>
    </li>
  );

  return (
    <form
      ref={formRef}
      method="post"
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-6"
      // Fix round 1 (I1, WCAG 2.4.11): a field that takes focus under the save bar is scrolled clear of it. Its scroll margin
      // (globals.css) covers a field the browser must scroll to; this covers one already in the window, which the browser leaves where it is.
      // scrollIntoView keeps that margin in whatever area scrolls (C142 r).
      onFocus={(event) => {
        const target = event.target as HTMLElement;
        if (!bar.current || bar.current.contains(target)) return;
        if (target.getBoundingClientRect().bottom > bar.current.getBoundingClientRect().top) target.scrollIntoView({ block: "nearest" });
      }}
    >
      {readOnly && (
        <p className="flex items-center gap-2 text-sm">
          <Lock aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          Only an owner can change plans and prices.
        </p>
      )}
      {fieldErrors.recommended && <p className="max-w-3xl text-sm text-destructive">{fieldErrors.recommended}</p>}
      <section aria-labelledby="offer-plans" className="flex min-w-0 flex-col gap-3">
        <h2 id="offer-plans" className="section-title">Plans</h2>
        <div className="grid min-w-0 gap-4 lg:grid-cols-3">
          {PLAN_KEYS.map((key, i) => {
            const plan = form.plans[key];
            const name = plan.name.trim() || PLAN_NAMES[key];
            const monthly = money(plan.monthly);
            const setup = money(plan.setup);
            const tier = plan.ai_tier ? tierName(plan.ai_tier as AiTier) : null;
            return (
              <article
                key={key}
                aria-labelledby={`offer-${key}-name`}
                className={`card flex min-w-0 flex-col gap-3 p-5 max-md:p-4 ${open === key ? "border-brand shadow-[0_0_0_3px_oklch(0.53_0.1_72/0.18)]" : ""}`}
              >
                <h3 id={`offer-${key}-name`} className="flex flex-wrap items-center gap-2 font-heading text-lg leading-6 font-semibold">
                  {name}
                  {form.recommended === key && <Chip tone="brand">Recommended on proposals</Chip>}
                  {flagged(key)}
                </h3>
                <div>
                  <p className="flex flex-wrap items-baseline gap-x-1.5">
                    <span className="text-[1.75rem] leading-9 font-semibold tracking-tight tabular-nums">{monthly ?? "No monthly fee"}</span>
                    {monthly && <span className="meta">a month per location</span>}
                  </p>
                  <p className="meta">{setup ? `${setup} setup per location` : "No setup fee"}</p>
                  <p className="meta">{key === "starter" ? "Option B on every proposal" : "Option A when you pick it"}</p>
                </div>
                <div className="flex flex-col gap-1 text-[0.8125rem] leading-5 text-muted-foreground">
                  <span>{`${CORE_MODULES.length + plan.includes.length} modules${tier ? ` · ${tier} included` : ""}`}</span>
                  {plan.usage.trim() && <span className="line-clamp-2">{plan.usage.trim()}</span>}
                  {/* the line check: green with a tick once the lines match the fee, else what is left to place */}
                  {checks[i]!.endsWith("They match.") ? (
                    <span className="flex items-start gap-1.5 font-medium text-success">
                      <CircleCheck aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                      Lines match the monthly fee
                    </span>
                  ) : (
                    <span className="flex items-start gap-1.5 font-medium text-warning">
                      <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                      {checks[i]}
                    </span>
                  )}
                </div>
                <div className="mt-auto flex justify-end border-t pt-3">{opener(key, name)}</div>
              </article>
            );
          })}
        </div>
        {/* the mark's rule, for the boxes in the plans' editors (their description) */}
        <p id="recommended-hint" hidden={!(PLAN_KEYS as readonly string[]).includes(open ?? "")} className="meta max-w-3xl">{`Recommended badge: ${OFFER_HELP.recommended}`}</p>
        {PLAN_KEYS.map((key, i) => {
          const plan = form.plans[key];
          const at = `plans.${key}`;
          const label = key === "starter" ? "Option B" : "Option A";
          // The badge as a proposal shows it (PG20): Starter is always Option B, and Growth or Complete is Option A when it is shown.
          const marked = (form.recommended || undefined) as PlanKey | undefined;
          const badge = recommendedOption(marked, key === "starter" ? "growth" : key, "starter") === (key === "starter" ? "b" : "a");
          return (
            // The plan's editor, with its option card beside it from 1280 px (under it below); hidden while the plan is closed.
            <div key={key} id={`offer-${key}`} hidden={open !== key} className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,48rem)_minmax(20rem,26rem)]">
              <Section legend={PLAN_NAMES[key]} hint={key === "starter" ? OFFER_HELP.starter : OFFER_HELP.optionA} wide readOnly={readOnly}>
                {!readOnly && <p className="meta">Blank lines and groups are left out when you save.</p>}
                <TextField label="Name" autoComplete="off" {...field(`${at}.name`, plan.name, (d, v) => { d.plans[key].name = v; })} />
                <label className="flex min-h-6 w-fit items-center gap-2 text-sm font-medium">
                  <input
                    id={`${at}.recommended`}
                    type="checkbox"
                    checked={form.recommended === key}
                    aria-describedby="recommended-hint"
                    onChange={(e) => edit((d) => { d.recommended = e.target.checked ? key : ""; })}
                    className="size-4 accent-primary"
                  />
                  Recommend this plan on proposals
                </label>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <TextField
                      label="Monthly fee per location ($)"
                      inputMode="decimal"
                      autoComplete="off"
                      hint={MONEY_HINT}
                      {...field(`${at}.monthly`, plan.monthly, (d, v) => { d.plans[key].monthly = v; })}
                    />
                    <p aria-hidden="true" className="text-sm font-medium tabular-nums">{checks[i]}</p>
                    <p aria-live="polite" className="sr-only">{spokenChecks[i]}</p>
                  </div>
                  <TextField
                    label="Setup fee per location ($)"
                    inputMode="decimal"
                    autoComplete="off"
                    hint={MONEY_HINT}
                    {...field(`${at}.setup`, plan.setup, (d, v) => { d.plans[key].setup = v; })}
                  />
                </div>
                <TextField label="Usage" autoComplete="off" hint={NO_PROMISES} {...field(`${at}.usage`, plan.usage, (d, v) => { d.plans[key].usage = v; })} />
                <TextField label="Term" autoComplete="off" hint={NO_PROMISES} {...field(`${at}.term`, plan.term, (d, v) => { d.plans[key].term = v; })} />
                <p className="meta">{`Line groups: ${OFFER_HELP.lines}`}</p>
                {plan.groups.map((group, g) => {
                  const groupAt = `${at}.groups.${g}`;
                  const lines = (d: Values) => d.plans[key].groups[g]!.lines;
                  // The next group takes this one's place; with none after it, focus goes to "Add a group".
                  const remove = () => moveRows((d) => { d.plans[key].groups.splice(g, 1); }, g < plan.groups.length - 1 ? `${groupAt}.title` : `${at}.add-group`, true);
                  return (
                    <div key={g} className="rounded-md border p-4">
                      <fieldset className="flex min-w-0 flex-col gap-4">
                        <legend className="mb-3 text-sm font-semibold">{`Group ${g + 1}`}</legend>
                        <TextField label="Group title" autoComplete="off" hint={OFFER_HELP.groupExample} {...field(`${groupAt}.title`, group.title, (d, v) => { d.plans[key].groups[g]!.title = v; })} />
                        {group.lines.map((line, l) => {
                          const lineAt = `${groupAt}.lines.${l}`;
                          return (
                            <Row key={l} legend={`Line ${l + 1}`}>
                              <div className="grid gap-4 sm:grid-cols-2">
                                <SelectField label="Module" hint={moduleHint(line.module)} {...field(`${lineAt}.module`, line.module, (d, v) => { lines(d)[l]!.module = v; })}>
                                  {MODULE_KEYS.map((module) => (
                                    <option key={module} value={module}>{MODULES[module].name}</option>
                                  ))}
                                </SelectField>
                                <TextField label="Title" autoComplete="off" hint={OFFER_HELP.lineExample} {...field(`${lineAt}.title`, line.title, (d, v) => { lines(d)[l]!.title = v; })} />
                                <div className="sm:col-span-2">
                                  <TextField label="What it does" autoComplete="off" hint={NO_PROMISES} {...field(`${lineAt}.what`, line.what, (d, v) => { lines(d)[l]!.what = v; })} />
                                </div>
                                <div className="sm:col-span-2">
                                  <TextField label="Why it is in here" autoComplete="off" hint={NO_PROMISES} {...field(`${lineAt}.why`, line.why, (d, v) => { lines(d)[l]!.why = v; })} />
                                </div>
                                <TextField
                                  label="Monthly price per location ($)"
                                  inputMode="decimal"
                                  autoComplete="off"
                                  {...field(`${lineAt}.monthly`, line.monthly, (d, v) => { lines(d)[l]!.monthly = v; })}
                                />
                              </div>
                              {!readOnly && (
                                <div>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={busy}
                                    // The next row takes this one's place; with none after it, focus goes to "Add a line".
                                    onClick={() => moveRows((d) => { lines(d).splice(l, 1); }, l < group.lines.length - 1 ? `${lineAt}.module` : `${groupAt}.add-line`, true)}
                                  >
                                    {`Remove line ${l + 1}`}
                                  </Button>
                                </div>
                              )}
                            </Row>
                          );
                        })}
                        {!readOnly && (
                          <div className="flex flex-wrap gap-3">
                            {group.lines.length < MAX_LINES && (
                              <Button
                                id={`${groupAt}.add-line`}
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={busy}
                                onClick={() => moveRows((d) => { lines(d).push(blankLine()); }, `${groupAt}.lines.${group.lines.length}.module`)}
                              >
                                Add a line
                              </Button>
                            )}
                            {confirming === groupAt ? (
                              // A group with typed lines asks first. "No" is the safe default, so focus lands on it.
                              <div role="group" aria-labelledby={`${groupAt}.remove-question`} className="flex flex-wrap items-center gap-3">
                                <p id={`${groupAt}.remove-question`} className="text-sm font-medium">{`Remove group ${g + 1} and its lines?`}</p>
                                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={remove}>
                                  Yes, remove
                                </Button>
                                <Button id={`${groupAt}.remove-no`} type="button" variant="outline" size="sm" onClick={() => ask(null, `${groupAt}.remove`)}>
                                  No
                                </Button>
                              </div>
                            ) : (
                              <Button
                                id={`${groupAt}.remove`}
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={busy}
                                onClick={() => (typedLines(group) ? ask(groupAt, `${groupAt}.remove-no`) : remove())}
                              >
                                {`Remove group ${g + 1}`}
                              </Button>
                            )}
                          </div>
                        )}
                      </fieldset>
                    </div>
                  );
                })}
                {!readOnly && plan.groups.length < MAX_GROUPS && (
                  <div>
                    <Button
                      id={`${at}.add-group`}
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => moveRows((d) => { d.plans[key].groups.push(blankGroup()); }, `${at}.groups.${plan.groups.length}.title`)}
                    >
                      Add a group
                    </Button>
                  </div>
                )}
                {moduleChecks(`${at}.includes`, "What this plan includes", OFFER_HELP.includes, (d) => d.plans[key].includes, plan.includes, true)}
                <SelectField label="AI tier included" hint={OFFER_HELP.aiTier} {...field(`${at}.ai_tier`, plan.ai_tier, (d, v) => { d.plans[key].ai_tier = v; })}>
                  <option value="">None</option>
                  {AI_TIERS.map((tier) => (
                    <option key={tier} value={tier}>{tierName(tier)}</option>
                  ))}
                </SelectField>
              </Section>
              <section aria-labelledby={`${at}.preview`} className="flex min-w-0 flex-col gap-2 xl:sticky xl:top-4">
                <h2 id={`${at}.preview`} className="text-sm font-medium">{`Preview: ${plan.name.trim() || PLAN_NAMES[key]} on a proposal`}</h2>
                <p className="meta">{`As ${label}, for one location, as if sent today (the date in UTC).`}</p>
                <div className="light pv-view pv-solo">
                  <OptionCard
                    option={planOption(previewPlan(plan), key, label, { locations: 1, discountBp, onboardingDays, today }, MODULES)}
                    discountBp={discountBp}
                    recommended={badge}
                    locations={1}
                    sent={today}
                    validUntil={validUntil}
                    heading="h3"
                  />
                </div>
              </section>
            </div>
          );
        })}
      </section>
      <section aria-labelledby="offer-extras" className="flex min-w-0 flex-col gap-3">
        <h2 id="offer-extras" className="section-title">Add-ons, terms and answers</h2>
        <ul aria-labelledby="offer-extras" className="card flex min-w-0 flex-col">
        {extra("addons", <Section bare readOnly={readOnly} legend="Add-ons" hint={OFFER_HELP.addonPrices}>
          {OPTIONAL_MODULES.map((key) => {
            // A module an AI tier includes is sold with the tier: the field stays editable so an old price can be cleared.
            const withTier = AI_TIERS.some((tier) => form.ai[tier].includes.includes(key));
            const at = `addon_prices.${key}`;
            const price = form.addon_prices[key] ?? blankPrice();
            // A module nobody has priced has no entry yet: the first edit makes it.
            const entry = (d: Values) => (d.addon_prices[key] ??= blankPrice());
            return (
              <Row key={key} legend={withSoon(key)}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField label="Monthly price per location ($)" inputMode="decimal" autoComplete="off" hint={withTier ? "Comes with an AI tier. Only a setup fee can be set; clear this price." : undefined} {...field(`${at}.monthly`, price.monthly, (d, v) => { entry(d).monthly = v; })} />
                  <TextField label="One-time setup fee ($)" inputMode="decimal" autoComplete="off" {...field(`${at}.setup`, price.setup, (d, v) => { entry(d).setup = v; })} />
                </div>
              </Row>
            );
          })}
        </Section>)}
        {extra("ai", <Section bare readOnly={readOnly} legend="AI add-on" hint={OFFER_HELP.aiAddon}>
          {AI_TIERS.map((tier) => {
            const at = `ai.${tier}`;
            const typed = form.ai[tier];
            return (
              <Row key={tier} legend={tierName(tier)}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField label="Display name" autoComplete="off" {...field(`${at}.name`, typed.name, (d, v) => { d.ai[tier].name = v; })} />
                  <TextField label="Monthly, per location" inputMode="decimal" autoComplete="off" hint={MONEY_HINT} {...field(`${at}.monthly`, typed.monthly, (d, v) => { d.ai[tier].monthly = v; })} />
                </div>
                {moduleChecks(`${at}.includes`, "Includes", null, (d) => d.ai[tier].includes, typed.includes, false)}
                <div className="grid gap-4 sm:grid-cols-2">
                  {USAGE_METRIC_KEYS.map((metric) => (
                    <TextField
                      key={metric}
                      label={USAGE_METRICS[metric].label}
                      inputMode="numeric"
                      autoComplete="off"
                      hint="A whole number per location each month. Leave blank for no cap."
                      {...field(`${at}.caps.${metric}`, typed.caps[metric], (d, v) => { d.ai[tier].caps[metric] = v; })}
                    />
                  ))}
                </div>
              </Row>
            );
          })}
        </Section>)}
        {extra("services", <Section bare readOnly={readOnly} legend="Services" hint={OFFER_HELP.services}>
          {SERVICE_KEYS.map((key) => (
            <Row key={key} legend={SERVICE_LABELS[key]}>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Monthly price ($)" inputMode="decimal" autoComplete="off" {...field(`service_prices.${key}.monthly`, form.service_prices[key].monthly, (d, v) => { d.service_prices[key].monthly = v; })} />
                <TextField label="Setup fee ($)" inputMode="decimal" autoComplete="off" {...field(`service_prices.${key}.setup`, form.service_prices[key].setup, (d, v) => { d.service_prices[key].setup = v; })} />
              </div>
            </Row>
          ))}
        </Section>)}
        {extra("annual", <Section bare readOnly={readOnly} legend="Annual prepay" hint={OFFER_HELP.annual}>
          <TextField
            label="Annual prepay discount (%)"
            inputMode="decimal"
            autoComplete="off"
            hint="For example 16.67."
            {...field("annual_discount", form.annual_discount, (d, v) => { d.annual_discount = v; })}
          />
        </Section>)}
        {extra("guarantee", <Section bare readOnly={readOnly} legend="Guarantee"
          hint={`${OFFER_HELP.guarantee}${guaranteeLive ? "" : " Neither is live yet, so proposals say no guarantee is offered yet."} ${OFFER_HELP.counsel}`}
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <TextField label="Calls answered (%)" inputMode="numeric" autoComplete="off" {...field("answer_rate", form.answer_rate, (d, v) => { d.answer_rate = v; })} />
            <TextField label="Texts sent in time (%)" inputMode="numeric" autoComplete="off" {...field("text_share", form.text_share, (d, v) => { d.text_share = v; })} />
            <TextField label="Within (seconds)" inputMode="numeric" autoComplete="off" {...field("text_seconds", form.text_seconds, (d, v) => { d.text_seconds = v; })} />
          </div>
        </Section>)}
        {extra("terms", <Section bare readOnly={readOnly} legend="Terms" hint={OFFER_HELP.terms}>
          <div className="grid gap-4 sm:grid-cols-3">
            <TextField label="Pilot (days)" inputMode="numeric" autoComplete="off" {...field("pilot_days", form.pilot_days, (d, v) => { d.pilot_days = v; })} />
            <TextField label="Onboarding (days)" inputMode="numeric" autoComplete="off" {...field("onboarding_days", form.onboarding_days, (d, v) => { d.onboarding_days = v; })} />
            <TextField label="Prices valid for (days)" inputMode="numeric" autoComplete="off" {...field("validity_days", form.validity_days, (d, v) => { d.validity_days = v; })} />
          </div>
          <TextField label="Booking link" type="url" autoComplete="off" {...field("booking_url", form.booking_url, (d, v) => { d.booking_url = v; })} />
          <TextField label="Reply email" type="email" autoComplete="off" {...field("reply_email", form.reply_email, (d, v) => { d.reply_email = v; })} />
        </Section>)}
        {extra("proof", <Section bare readOnly={readOnly} legend="Proof" hint={OFFER_HELP.proof}>
          <TextField
            label="Demo workspace link"
            type="url"
            autoComplete="off"
            hint={'Leave blank until the demo workspace is hosted. Proposals show it under "See it working".'}
            {...field("demo_url", form.demo_url, (d, v) => { d.demo_url = v; })}
          />
        </Section>)}
        {extra("faq", <Section bare readOnly={readOnly} legend="Approved answers" hint={OFFER_HELP.faq}>
          {!readOnly && <p className="meta">To remove a question, clear its fields. Blank ones are left out when you save.</p>}
          {form.faq.map((entry, i) => (
            <Row key={i} legend={`Question ${i + 1}`}>
              <TextField label="Question" autoComplete="off" {...field(`faq.${i}.question`, entry.question, (d, v) => { d.faq[i]!.question = v; })} />
              <TextAreaField label="Answer" {...field(`faq.${i}.answer`, entry.answer, (d, v) => { d.faq[i]!.answer = v; })} />
            </Row>
          ))}
          {!readOnly && form.faq.length < MAX_FAQ && (
            <div>
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => moveRows((d) => { d.faq.push(blankFaq()); }, `faq.${form.faq.length}.question`)}>
                Add a question
              </Button>
            </div>
          )}
        </Section>)}
        </ul>
      </section>
      {!readOnly && (
        <>
          {/* "Check the highlighted fields" goes with the field errors when every one of them was hidden by a removal. */}
          {/* Task 98-4a: the save bar stays at the bottom of the window (pinned on a phone), with what is unsaved */}
          {/* data-sticky-bar: focus scrolls clear of it at every width (globals.css, fix round 1 I1) */}
          <div
            data-pinned-bar
            data-sticky-bar
            ref={bar}
            className="sticky bottom-0 z-10 -mx-8 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t bg-background/95 px-8 py-3 backdrop-blur max-md:fixed max-md:inset-x-0 max-md:mx-0 max-md:px-4"
          >
            <div className="flex min-w-0 flex-col">
              <FormError id="offer-error" message={fieldIds.length > 0 && fieldIds.every(rowKeyed) ? null : error} />
              {/* one live line, so a screen reader hears "Unsaved changes" once when it appears, and "Saved." after a save (fix round 1, I2) */}
              <p role="status" className={`text-sm font-medium ${!saved && dirty ? "text-warning" : ""}`}>{saved ? "Saved." : dirty ? "Unsaved changes" : ""}</p>
            </div>
            <Button type="submit" disabled={busy} className="max-md:h-11 max-md:flex-1">
              <Save aria-hidden="true" />
              Save plans and prices
            </Button>
          </div>
        </>
      )}
    </form>
  );
}

// One card per part of the offer; the legend names it, and the hint (when there is one) is read with it. A card is 48rem wide at most;
// `wide` leaves its width to the grid a plan sits in.
// Task 98-4a: `bare`, for a part opened under its row: no card of its own, and the legend for a screen reader only (the row shows the name).
// `readOnly` (an admin): every control in it disabled.
function Section({ legend, hint, wide, bare, readOnly, children }: { legend: string; hint?: string; wide?: boolean; bare?: boolean; readOnly?: boolean; children: ReactNode }) {
  const hintId = useId();
  return (
    <div className={bare ? "min-w-0 max-w-3xl" : wide ? "card min-w-0 p-5" : "card max-w-3xl p-5"}>
      <fieldset disabled={readOnly} aria-describedby={hint ? hintId : undefined} className="flex min-w-0 flex-col gap-4">
        <legend className={bare ? "sr-only" : "section-title mb-3"}>{legend}</legend>
        {hint && <p id={hintId} className="meta">{hint}</p>}
        {children}
      </fieldset>
    </div>
  );
}

// A numbered row ("Line 2"), so a screen reader hears which row a repeated label belongs to.
function Row({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <div className="border-t pt-4">
      <fieldset className="flex min-w-0 flex-col gap-4">
        <legend className="mb-3 text-sm font-medium text-muted-foreground">{legend}</legend>
        {children}
      </fieldset>
    </div>
  );
}
