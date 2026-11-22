"use client";

import { ArrowLeft, ArrowRight, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { formatMoneyShort } from "@/lib/money";
import { APPLY_COPY } from "@/lib/funding/apply-copy";
import { FUNDING_KINDS, homeSchema, type IntakeFacts, type IntakeSummary, step2Schema, step3Schema } from "@/lib/funding/intake";
import { LINK_COPY } from "@/lib/funding/link-copy";
import type { LinkAuthorization, LinkDocument, PortalView } from "@/lib/vault/link";
import { Closed, DocumentItem } from "../link-page";
import { post } from "../link-post";
import { type OnRecordChoices, PortalFooter } from "../portal-footer";
import { ApplyFrame, CARD, StepCard } from "./apply-frame";
import {
  advanceRows, BusinessFields, focusFirstInvalid, type HomeDefaults, HomeFields, issuesToErrors, type NeedDefaults, NeedFields, OwnerFields, yesNoValue,
} from "./fields";
import { HeldBoxes } from "./held-boxes";
import { SecureDetails } from "./secure-details";
import { SignStep } from "./sign-step";
import { heldAfterSave, recordAfterConfirm, recordAfterSave, step2Preferences } from "./held";
import { answerNotes, dollarsText, type HeldGroup, moneyCents } from "./steps";

type Answers = PortalView["application"]["answers"];
// F2-C1: the loans or advances on record as step 2 shows them again: Yes with each row, No when none are open, else unanswered
function advancesShown(answers: Answers): { has_advances: string; advances: { lender: string; balance: string; payment: string; every: string }[] } {
  const rows = Array.isArray(answers.advances) ? answers.advances : [];
  const count = answers.existing_advances;
  return {
    has_advances: rows.length > 0 || (typeof count === "number" && count > 0) ? "yes" : count === 0 ? "no" : "",
    advances: rows.map((r) => ({ lender: r.lender, balance: dollarsText(r.balance_cents), payment: r.payment_cents === null ? "" : dollarsText(r.payment_cents), every: r.payment_every ?? "" })),
  };
}
type Step = 2 | 3 | 4 | 5;
const text = (value: unknown) => (typeof value === "string" ? value : "");
const cents = (value: unknown) => (typeof value === "number" ? dollarsText(value) : "");
const kindOf = (answers: Answers) =>
  Object.entries(FUNDING_KINDS).find(([, product]) => product !== null && product === answers.product)?.[0] ?? (answers.amount_cents !== null ? "Not sure" : "");

// a sum typed in dollars, as the schema takes it: undefined when left blank, NaN when it is not an amount (marked by the page)
const typedCents = (text: string) => (text === "" ? undefined : (moneyCents(text) ?? Number.NaN));
const HOME_KEYS = ["home_street", "home_city", "home_state", "home_zip", "home_phone"] as const;

// Step 2's answers as the form holds them, for the schema, the notes and the route
function business(data: FormData, owners: number[]) {
  const t = (name: string) => String(data.get(name) ?? "").trim();
  const month = t("started_month");
  const year = t("started_year");
  const sales = t("monthly_sales");
  const owing = t("has_advances");
  // F2-C1: the rows only once the answer is Yes (a row typed before choosing No is not sent)
  const rows = owing === "yes" ? advanceRows(data) : [];
  return {
    legal_name: t("legal_name"),
    dba: t("dba"),
    entity_type: t("entity_type"),
    industry: t("industry"),
    state: t("state"),
    started: month && /^\d{4}$/.test(year) ? `${year}-${month}` : "",
    monthly_sales_cents: sales === "" ? undefined : (moneyCents(sales) ?? Number.NaN),
    credit_range: t("credit_range"),
    owners: owners.map((key) => ({ name: t(`owner-${key}-name`), email: t(`owner-${key}-email`), ownership_percent: t(`owner-${key}-share`) })),
    // F2-C1 (funding F-2 spec §6.2): the new questions
    business_street: t("business_street"),
    business_city: t("business_city"),
    business_zip: t("business_zip"),
    location_phone: t("location_phone"),
    website: t("website"),
    incorporation_state: t("incorporation_state"),
    annual_sales_cents: typedCents(t("annual_sales")),
    card_sales_cents: typedCents(t("card_sales")) ?? null,
    property_type: t("property_type"),
    property_current: t("property_current"),
    property_payment_cents: typedCents(t("property_payment")) ?? null,
    landlord_name: t("landlord_name"),
    landlord_contact: t("landlord_contact"),
    landlord_phone: t("landlord_phone"),
    seasonal: t("seasonal") || undefined,
    has_advances: owing || undefined,
    advances: rows.map((r) => ({ lender: r.lender, balance_cents: typedCents(r.balance), payment_cents: typedCents(r.payment) ?? null, payment_every: r.every || null })),
  };
}
// F2-C1: the money answers the schema cannot read as dollars, each marked in the page's words (the advances' too)
function moneyErrors(b: ReturnType<typeof business>): Record<string, string> {
  const found: Record<string, string> = {};
  const check = (key: string, value: number | null | undefined, required = false) => {
    if (value === undefined ? required : value !== null && !Number.isFinite(value)) found[key] = LINK_COPY.enterAmount;
  };
  check("monthly_sales_cents", b.monthly_sales_cents, true);
  check("annual_sales_cents", b.annual_sales_cents, true);
  check("card_sales_cents", b.card_sales_cents);
  check("property_payment_cents", b.property_payment_cents);
  b.advances.forEach((r, i) => {
    check(`advances.${i}.balance_cents`, r.balance_cents, true);
    check(`advances.${i}.payment_cents`, r.payment_cents);
  });
  return found;
}
const facts = (b: ReturnType<typeof business>): IntakeFacts => ({
  started: b.started || undefined,
  monthly_sales_cents: Number.isFinite(b.monthly_sales_cents) ? b.monthly_sales_cents : undefined,
  existing_advances: b.has_advances === "yes" ? Math.min(Math.max(b.advances.length, 1), 2) : b.has_advances === "no" ? 0 : undefined, // a Yes is at least one
  credit_range: b.credit_range || undefined,
  state: b.state || undefined,
  industry: b.industry || undefined,
});

export type ApplicationStepsProps = {
  business: string; // the client's name, in the bar
  logoUrl: string | null;
  startAt: Step;
  answers: Answers;
  summary: IntakeSummary | null; // §11.3's lowest bars, for the notes; null: no notes
  held: HeldGroup[];
  documents: LinkDocument[];
  helpers: Record<number, string | null>;
  details: PortalView["details"];
  boxes: LinkAuthorization[]; // the permissions signed with the application (§12)
  disclosure: string[]; // portal signing's own disclosure for this business, the lines its consent records (C425, C448)
  document: string[]; // the application's own words as its PDF prints them, the lines the sign route keeps (C460)
  certification: string; // the application's certification, shown again by the signature (C460)
  today: string; // "Nov 8, 2026" in the client's zone
  todayIso: string;
  shown: string; // C472: the hash of `document` and `disclosure` as shown, posted with Sign and send
  identity?: ReactNode; // ES-2a fix round 1 (item 1): the emailed code step before Sign and send, drawn on the server
  footer: { line: string | null; privacyUrl: string | null; preferences: OnRecordChoices; canClose: boolean };
};

/**
 * Steps 2 to 5 of the online application, inside the portal link while the application is unfinished (Task F1-4, funding spec §11, §12,
 * §13.4, §17.4; C417, C419): one card per step with Back and Continue, the route beside it, Save and finish later in the bar. Each Continue
 * saves its step (steps 2 and 3 through /answers, checked first by the same schema); step 2 first saves a no for each held box unticked
 * (the preferences save), so step 2 confirms only what is still ticked. Step 4 uploads and the secure details save on their own. The footer
 * is the portal's.
 */
export function ApplicationSteps(p: ApplicationStepsProps) {
  const [step, setStep] = useState<Step>(p.startAt);
  const [answers, setAnswers] = useState<Answers>(p.answers);
  const [kind, setKind] = useState(() => kindOf(p.answers));
  const [held, setHeld] = useState<HeldGroup[]>(p.held);
  // what is on record for the two choices, moved by each save on this page (EN707 I1): step 2 and the footer state these, never page load's
  const [onRecord, setOnRecord] = useState<OnRecordChoices>(p.footer.preferences);
  const [owners, setOwners] = useState<number[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const today = new Date(`${p.todayIso}T12:00:00Z`); // the client's today, for the months in business and the date checks
  const number = (value: unknown) => (typeof value === "number" ? value : undefined);
  const [notes, setNotes] = useState(() =>
    answerNotes(
      p.summary,
      {
        started: text(p.answers.started) || undefined,
        monthly_sales_cents: number(p.answers.monthly_sales_cents),
        existing_advances: number(p.answers.existing_advances),
        credit_range: text(p.answers.credit_range) || undefined,
        state: text(p.answers.state) || undefined,
        industry: text(p.answers.industry) || undefined,
      },
      today,
    ),
  );
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  // C460: step 5 shows the application's words as the server composes them now; a step's answers saved since page load reload them first
  const [reloading, reload] = useTransition();
  const [failed, setFailed] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  // QF-6 (QA-3 row 8, PUBLIC-F03): step 3 as typed when Back left it (its form goes with the step), shown again when the client comes back
  // to it; null once step 3 is saved, so it shows what was saved
  const [needTyped, setNeedTyped] = useState<NeedDefaults | null>(null);
  const [homeTyped, setHomeTyped] = useState<HomeDefaults | null>(null); // F2-C1: step 4's address as typed when Back left it, as step 3's
  const [closed, setClosed] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const moved = useRef(false);
  const nextOwner = useRef(1);

  useEffect(() => {
    if (moved.current) titleRef.current?.focus(); // a new step: focus its title, so a screen reader starts there
  }, [step]);
  const go = (to: Step) => {
    moved.current = true;
    setErrors({});
    setFailed(null);
    setNotice(null); // QF-6 (QA-3 row 54, PUBLIC-F07): Save and finish later's answer was about the step left
    setStep(to);
  };
  const back = (to: Step) => {
    const form = step === 3 || step === 4 ? formRef.current : null;
    if (form) {
      const data = new FormData(form);
      const t = (name: string) => String(data.get(name) ?? "");
      if (step === 3) setNeedTyped({ amount: t("amount"), use_of_funds: t("use_of_funds"), needed_by: t("needed_by"), kind: t("kind"), business_purpose: data.has("business_purpose") });
      else setHomeTyped(Object.fromEntries(HOME_KEYS.map((k) => [k, t(k)])));
    }
    go(to);
  };
  const refused = (message: string, status?: number) => setFailed(status === 409 ? LINK_COPY.answersClosed : message);
  const invalidNow = (found: Record<string, string>) => {
    setErrors(found);
    setFailed(LINK_COPY.fixFields);
    queueMicrotask(() => focusFirstInvalid(formRef.current));
  };

  async function saveLater() {
    setNotice(null);
    const answer = await post("/new-link", {}, LINK_COPY.newLinkFailed).catch(() => ({ ok: false as const, message: LINK_COPY.newLinkFailed }));
    setNotice(answer.ok ? { text: LINK_COPY.newLinkSent, error: false } : { text: answer.message, error: true });
  }

  async function onBusiness(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const typed = business(data, owners);
    const checked = step2Schema(today).safeParse(typed);
    const found = { ...(checked.success ? {} : issuesToErrors(checked.error.issues)), ...moneyErrors(typed) };
    if (!checked.success || Object.keys(found).length > 0) return invalidNow(found);
    setBusy(true);
    setErrors({});
    setFailed(null);
    // C419: each held box unticked is a no on record before step 2 confirms the rest; the other question goes as null, so what is on record
    // stands, an opt-out made elsewhere while the page was open included (C452)
    const kept = new Set(held.filter((g) => data.has(`held-${g.key}`)).map((g) => g.key));
    let record = onRecord;
    let confirming = held;
    if (kept.size < held.length) {
      const prefs = step2Preferences(held, kept);
      const saved = await post("/preferences", prefs, LINK_COPY.answersFailed).catch(() => ({ ok: false as const, message: LINK_COPY.answersFailed }));
      if (!saved.ok) {
        setBusy(false);
        return refused(saved.message);
      }
      record = recordAfterSave(prefs, onRecord);
      confirming = heldAfterSave(held, kept);
      setOnRecord(record);
      setHeld(confirming);
    }
    const answer = await post("/answers", { step: 2, answers: checked.data }, LINK_COPY.answersFailed).catch(() => ({ ok: false as const, message: LINK_COPY.answersFailed }));
    setBusy(false);
    if (!answer.ok) return refused(answer.message, "status" in answer ? answer.status : undefined);
    setOnRecord(recordAfterConfirm(record, confirming));
    setHeld([]); // step 2 confirmed what was still ticked
    setOwners([]); // saved on the file (at most 3 from the application, ever); a later step 2 adds no one again unless typed again
    const d = checked.data;
    setAnswers((was) => ({
      ...was,
      legal_name: d.legal_name,
      dba: d.dba || null,
      entity_type: d.entity_type,
      industry: d.industry,
      state: d.state,
      started: d.started,
      monthly_sales_cents: d.monthly_sales_cents,
      existing_advances: d.existing_advances,
      credit_range: d.credit_range,
      business_street: d.business_street,
      business_city: d.business_city,
      business_zip: d.business_zip,
      location_phone: d.location_phone,
      website: d.website,
      incorporation_state: d.incorporation_state,
      annual_sales_cents: d.annual_sales_cents,
      card_sales_cents: d.card_sales_cents,
      property_type: d.property_type,
      property_current: d.property_current,
      property_payment_cents: d.property_payment_cents,
      landlord_name: d.landlord_name || null,
      landlord_contact: d.landlord_contact || null,
      landlord_phone: d.landlord_phone,
      seasonal: d.seasonal,
      advances: d.advances,
    }));
    go(3);
  }

  // F2-C1 (§6.2): step 4's home address, saved on Continue before the page to sign
  async function onHome(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const checked = homeSchema.safeParse(Object.fromEntries(HOME_KEYS.map((k) => [k, String(data.get(k) ?? "").trim()])));
    if (!checked.success) return invalidNow(issuesToErrors(checked.error.issues));
    setBusy(true);
    setErrors({});
    setFailed(null);
    const answer = await post("/answers", { step: 4, answers: checked.data }, LINK_COPY.answersFailed).catch(() => ({ ok: false as const, message: LINK_COPY.answersFailed }));
    setBusy(false);
    if (!answer.ok) return refused(answer.message, "status" in answer ? answer.status : undefined);
    setAnswers((was) => ({ ...was, ...checked.data }));
    setHomeTyped(null);
    reload(() => router.refresh()); // C460: the application's words as they are now, the answers saved on steps 2 to 4 included
    go(5);
  }

  async function onNeed(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const t = (name: string) => String(data.get(name) ?? "").trim();
    const amount = moneyCents(t("amount"));
    const typed = { amount_cents: amount ?? 1, use_of_funds: t("use_of_funds"), needed_by: t("needed_by") || null, kind: t("kind"), business_purpose: data.has("business_purpose") };
    const checked = step3Schema(today).safeParse(typed);
    const found = checked.success ? {} : issuesToErrors(checked.error.issues);
    if (amount === null) found.amount_cents = LINK_COPY.enterAmount;
    if (!checked.success || Object.keys(found).length > 0) return invalidNow(found);
    setBusy(true);
    setErrors({});
    setFailed(null);
    const answer = await post("/answers", { step: 3, answers: checked.data }, LINK_COPY.answersFailed).catch(() => ({ ok: false as const, message: LINK_COPY.answersFailed }));
    setBusy(false);
    if (!answer.ok) return refused(answer.message, "status" in answer ? answer.status : undefined);
    const d = checked.data;
    setAnswers((was) => ({ ...was, amount_cents: d.amount_cents, use_of_funds: d.use_of_funds, needed_by: d.needed_by, product: FUNDING_KINDS[d.kind] }));
    setKind(d.kind);
    setNeedTyped(null);
    go(4);
  }

  const nav = (to: Step | null, form?: string) => (
    <>
      <p role="status" className="text-sm font-medium text-destructive empty:hidden">
        {failed}
      </p>
      <div className="flex items-center justify-between gap-3 max-sm:flex-col-reverse max-sm:items-stretch">
        {to ? (
          <Button type="button" variant="ghost" onClick={() => back(to)} className="max-sm:h-11">
            <ArrowLeft aria-hidden="true" />
            {LINK_COPY.back}
          </Button>
        ) : (
          <span className="meta">{LINK_COPY.saveLaterHint}</span>
        )}
        <Button type="submit" form={form} size="lg" disabled={busy} className="max-sm:h-11">
          {busy ? LINK_COPY.sending : LINK_COPY.continue}
          <ArrowRight aria-hidden="true" />
        </Button>
      </div>
    </>
  );

  const company = text(answers.dba) || text(answers.legal_name);

  return (
    <ApplyFrame
      business={p.business}
      logoUrl={p.logoUrl}
      current={step}
      action={
        !closed && (
          <Button type="button" variant="ghost" onClick={saveLater} className="max-sm:h-11">
            <Save aria-hidden="true" />
            {LINK_COPY.saveLater}
          </Button>
        )
      }
      notice={
        <p role="status" className={notice?.error ? "text-sm font-medium text-destructive empty:hidden" : "rounded-md bg-success-soft px-3 py-2 text-sm font-medium empty:hidden"}>
          {notice?.text}
        </p>
      }
    >
      {closed ? (
        <Closed />
      ) : step === 2 ? (
        <form
          ref={formRef}
          key="business"
          method="post"
          onSubmit={onBusiness}
          onChange={(event) => setNotes(answerNotes(p.summary, facts(business(new FormData(event.currentTarget), owners)), today))}
          noValidate
          aria-labelledby="apply-step-title"
          className={CARD}
        >
          <StepCard current={2} title={LINK_COPY.applyStepBusiness} lead={APPLY_COPY.businessLead} titleRef={titleRef}>
            <HeldBoxes idPrefix="step" held={held} />
            <BusinessFields
              prefix="b"
              values={{
                legal_name: text(answers.legal_name),
                dba: text(answers.dba),
                entity_type: text(answers.entity_type),
                industry: text(answers.industry),
                state: text(answers.state),
                started: text(answers.started),
                monthly_sales: cents(answers.monthly_sales_cents),
                existing_advances: typeof answers.existing_advances === "number" ? String(answers.existing_advances) : "",
                credit_range: text(answers.credit_range),
                business_street: text(answers.business_street),
                business_city: text(answers.business_city),
                business_zip: text(answers.business_zip),
                location_phone: text(answers.location_phone),
                website: text(answers.website),
                incorporation_state: text(answers.incorporation_state),
                annual_sales: cents(answers.annual_sales_cents),
                card_sales: cents(answers.card_sales_cents),
                property_type: text(answers.property_type),
                property_current: yesNoValue(answers.property_current),
                property_payment: cents(answers.property_payment_cents),
                landlord_name: text(answers.landlord_name),
                landlord_contact: text(answers.landlord_contact),
                landlord_phone: text(answers.landlord_phone),
                seasonal: yesNoValue(answers.seasonal),
                ...advancesShown(answers),
              }}
              errors={errors}
              notes={notes}
            />
            <OwnerFields
              prefix="b"
              keys={owners}
              errors={errors}
              onAdd={() => setOwners((was) => [...was, nextOwner.current++])}
              onRemove={(key) => setOwners((was) => was.filter((k) => k !== key))}
            />
            {nav(null)}
          </StepCard>
        </form>
      ) : step === 3 ? (
        <form ref={formRef} key="need" method="post" onSubmit={onNeed} noValidate aria-labelledby="apply-step-title" className={CARD}>
          <StepCard current={3} title={LINK_COPY.applyStepNeed} lead={LINK_COPY.needLead} titleRef={titleRef}>
            <NeedFields
              prefix="n"
              values={
                needTyped ?? {
                  amount: cents(answers.amount_cents),
                  use_of_funds: text(answers.use_of_funds),
                  needed_by: text(answers.needed_by),
                  kind,
                  business_purpose: typeof answers.amount_cents === "number",
                }
              }
              errors={errors}
              todayIso={p.todayIso}
            />
            {nav(2)}
          </StepCard>
        </form>
      ) : step === 4 ? (
        <section aria-labelledby="apply-step-title" className={CARD}>
          <StepCard current={4} title={APPLY_COPY.stepStatements} lead={APPLY_COPY.statementsLead} titleRef={titleRef}>
            {p.documents.length > 0 && (
              <ul className="flex flex-col gap-3">
                {p.documents.map((item) => (
                  <DocumentItem key={item.requestId} item={item} extra={{ due: null, helper: p.helpers[item.requestId] ?? null }} onUploaded={() => {}} />
                ))}
              </ul>
            )}
            <form ref={formRef} id="apply-home" key="home" method="post" onSubmit={onHome} noValidate>
              <HomeFields
                prefix="h"
                legend={APPLY_COPY.homeTitle}
                lead={APPLY_COPY.homeLead}
                values={homeTyped ?? Object.fromEntries(HOME_KEYS.map((k) => [k, text(answers[k])]))}
                errors={errors}
              />
            </form>
            {p.details.asked && <SecureDetails details={p.details} />}
            <div className="flex flex-col gap-5">{nav(3, "apply-home")}</div>
          </StepCard>
        </section>
      ) : (
        <SignStep
          titleRef={titleRef}
          heading={[company, typeof answers.amount_cents === "number" ? formatMoneyShort(answers.amount_cents) : ""].filter(Boolean).join(" · ")}
          document={p.document}
          certification={p.certification}
          boxes={p.boxes}
          disclosure={p.disclosure}
          today={p.today}
          shown={p.shown}
          waiting={reloading}
          identity={p.identity}
          onBack={() => go(4)}
          onChanged={() => reload(() => router.refresh())}
        />
      )}
      <PortalFooter
        line={p.footer.line}
        privacyUrl={p.footer.privacyUrl}
        preferences={onRecord}
        held={held}
        onSaved={(sent, ticked) => {
          setOnRecord((was) => recordAfterSave(sent, was));
          setHeld((was) => heldAfterSave(was, ticked));
        }}
        canClose={p.footer.canClose}
        closed={closed}
        onClosed={() => setClosed(true)}
      />
    </ApplyFrame>
  );
}
