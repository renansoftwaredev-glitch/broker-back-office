"use client";

import { ArrowLeft, ArrowRight, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { formatMoneyShort } from "@/lib/money";
import { FUNDING_KINDS, type IntakeFacts, type IntakeSummary, step2Schema, step3Schema } from "@/lib/funding/intake";
import { LINK_COPY } from "@/lib/funding/link-copy";
import type { LinkAuthorization, LinkDocument, PortalView } from "@/lib/vault/link";
import { Closed, DocumentItem } from "../link-page";
import { post } from "../link-post";
import { type OnRecordChoices, PortalFooter } from "../portal-footer";
import { ApplyFrame, CARD, StepCard } from "./apply-frame";
import { BusinessFields, focusFirstInvalid, issuesToErrors, type NeedDefaults, NeedFields, OwnerFields } from "./fields";
import { HeldBoxes } from "./held-boxes";
import { SecureDetails } from "./secure-details";
import { SignStep } from "./sign-step";
import { heldAfterSave, recordAfterConfirm, recordAfterSave, step2Preferences } from "./held";
import { answerNotes, dollarsText, type HeldGroup, moneyCents } from "./steps";

type Answers = PortalView["application"]["answers"];
type Step = 2 | 3 | 4 | 5;
const text = (value: unknown) => (typeof value === "string" ? value : "");
const cents = (value: unknown) => (typeof value === "number" ? dollarsText(value) : "");
const kindOf = (answers: Answers) =>
  Object.entries(FUNDING_KINDS).find(([, product]) => product !== null && product === answers.product)?.[0] ?? (answers.amount_cents !== null ? "Not sure" : "");

// Step 2's answers as the form holds them, for the schema, the notes and the route
function business(data: FormData, owners: number[]) {
  const t = (name: string) => String(data.get(name) ?? "").trim();
  const month = t("started_month");
  const year = t("started_year");
  const sales = t("monthly_sales");
  const advances = t("existing_advances");
  return {
    legal_name: t("legal_name"),
    dba: t("dba"),
    entity_type: t("entity_type"),
    industry: t("industry"),
    state: t("state"),
    started: month && /^\d{4}$/.test(year) ? `${year}-${month}` : "",
    monthly_sales_cents: sales === "" ? undefined : (moneyCents(sales) ?? Number.NaN),
    existing_advances: advances === "" ? undefined : Number(advances),
    credit_range: t("credit_range"),
    owners: owners.map((key) => ({ name: t(`owner-${key}-name`), email: t(`owner-${key}-email`), ownership_percent: t(`owner-${key}-share`) })),
  };
}
const facts = (b: ReturnType<typeof business>): IntakeFacts => ({
  started: b.started || undefined,
  monthly_sales_cents: Number.isFinite(b.monthly_sales_cents) ? b.monthly_sales_cents : undefined,
  existing_advances: b.existing_advances,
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
    const form = step === 3 ? formRef.current : null;
    if (form) {
      const data = new FormData(form);
      const t = (name: string) => String(data.get(name) ?? "");
      setNeedTyped({ amount: t("amount"), use_of_funds: t("use_of_funds"), needed_by: t("needed_by"), kind: t("kind"), business_purpose: data.has("business_purpose") });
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
    const found = checked.success ? {} : issuesToErrors(checked.error.issues);
    if (typed.monthly_sales_cents !== undefined && !Number.isFinite(typed.monthly_sales_cents)) found.monthly_sales_cents = LINK_COPY.enterAmount;
    if (typed.monthly_sales_cents === undefined) found.monthly_sales_cents = LINK_COPY.enterAmount;
    if (typed.existing_advances === undefined) found.existing_advances = LINK_COPY.chooseAdvances;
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
    }));
    go(3);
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

  const nav = (to: Step | null) => (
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
        <Button type="submit" size="lg" disabled={busy} className="max-sm:h-11">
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
          <StepCard current={2} title={LINK_COPY.applyStepBusiness} lead={LINK_COPY.businessLead} titleRef={titleRef}>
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
          <StepCard current={4} title={LINK_COPY.applyStepStatements} lead={LINK_COPY.statementsLead} titleRef={titleRef}>
            {p.documents.length > 0 && (
              <ul className="flex flex-col gap-3">
                {p.documents.map((item) => (
                  <DocumentItem key={item.requestId} item={item} extra={{ due: null, helper: p.helpers[item.requestId] ?? null }} onUploaded={() => {}} />
                ))}
              </ul>
            )}
            {p.details.asked && <SecureDetails details={p.details} />}
            <form
              method="post"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                reload(() => router.refresh()); // C460: the application's words as they are now, the answers saved on steps 2 to 4 included
                go(5);
              }}
            >
              {nav(3)}
            </form>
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
