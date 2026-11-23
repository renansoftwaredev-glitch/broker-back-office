"use client";

import { ArrowLeft, ArrowRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useRef, useState, useTransition } from "react";
import { BusinessBar } from "@/components/booking/business-bar";
import { Button } from "@/components/ui/button";
import { APPLY_COPY } from "@/lib/funding/apply-copy";
import { homeSchema } from "@/lib/funding/intake";
import { LINK_COPY } from "@/lib/funding/link-copy";
import type { LinkAuthorization, LinkDocument, PortalView } from "@/lib/vault/link";
import { DocumentItem } from "../link-page";
import { post } from "../link-post";
import { type OnRecordChoices, PortalFooter } from "../portal-footer";
import { ApplyFrame, CARD, StepCard } from "./apply-frame";
import { focusFirstInvalid, type HomeDefaults, HomeFields, issuesToErrors } from "./fields";
import { recordAfterSave } from "./held";
import { SecureDetails } from "./secure-details";
import { SignStep } from "./sign-step";
import { OWNER_STOPS } from "./steps";

type Step = 1 | 2 | 3;
const HOME_KEYS = ["home_street", "home_city", "home_state", "home_zip", "home_phone"] as const;
const TOTAL = OWNER_STOPS.length;

export type OwnerStepsProps = {
  business: string; // the client's name, in the bar: who asks
  logoUrl: string | null;
  intro: string; // EN908 (M5): who listed them, on which business's application
  startAt: Step;
  home: HomeDefaults; // their home address and phone as on record
  details: PortalView["details"];
  documents: LinkDocument[]; // F2-J (ruling EN941, 7): what their own link asks them for: their photo ID
  boxes: LinkAuthorization[]; // their two permissions, signed with their copy
  disclosure: string[];
  document: string[]; // their own copy's words, as its PDF prints them (only their own last 4)
  heading: string; // "Brightline Plumbing LLC · $60,000"
  certification: string;
  today: string;
  shown: string; // shownHash(document, disclosure), made on the server (C472)
  footer: { line: string | null; privacyUrl: string | null; preferences: OnRecordChoices };
  identity?: ReactNode; // ES-2a fix round 1 (item 1): the emailed code step before Sign and send, drawn on the server
};

/**
 * Task F2-C2 (funding F-2 spec §6.3, §6.4, §6.5): an owner's own link while their copy is unsigned: one short page in plain words. The bar
 * names who asks, the lead says what for, then three stops: their home address (saved through /answers to their own contact), their
 * identity numbers through the sealed route (no EIN: the business's) with their own photo ID (F2-J: asked on their own link, never on the
 * applicant's), and their own copy to sign with the two permissions. Each Continue
 * saves its step; the footer is the portal's (no Close my file: the file is the applicant's).
 */
export function OwnerSteps(p: OwnerStepsProps) {
  const [step, setStep] = useState<Step>(p.startAt);
  const [home, setHome] = useState<HomeDefaults>(p.home);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [onRecord, setOnRecord] = useState<OnRecordChoices>(p.footer.preferences);
  const [reloading, reload] = useTransition();
  const router = useRouter();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const moved = useRef(false);

  useEffect(() => {
    if (moved.current) titleRef.current?.focus(); // a new step: its title first, for a screen reader
  }, [step]);
  const go = (to: Step) => {
    moved.current = true;
    setErrors({});
    setFailed(null);
    setStep(to);
  };

  async function onHome(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const typed = Object.fromEntries(HOME_KEYS.map((k) => [k, String(data.get(k) ?? "").trim()]));
    const checked = homeSchema.safeParse(typed);
    if (!checked.success) {
      setErrors(issuesToErrors(checked.error.issues));
      setFailed(LINK_COPY.fixFields);
      queueMicrotask(() => focusFirstInvalid(formRef.current));
      return;
    }
    setBusy(true);
    setErrors({});
    setFailed(null);
    const answer = await post("/answers", { step: 4, answers: checked.data }, LINK_COPY.answersFailed).catch(() => ({ ok: false as const, message: LINK_COPY.answersFailed }));
    setBusy(false);
    if (!answer.ok) return setFailed("status" in answer && answer.status === 409 ? LINK_COPY.answersClosed : answer.message);
    setHome(typed);
    reload(() => router.refresh()); // their copy's words as they are now, with the address just saved
    go(2);
  }

  // C460: the copy's words as the server composes them now, the numbers just saved included (their last 4), before the page to sign
  const toSign = () => {
    reload(() => router.refresh());
    go(3);
  };
  // Back and Continue: on step 1 Continue submits its form (saving the address); on step 2 the numbers save on their own, so it moves on
  const nav = (back: Step | null) => (
    <>
      <p role="status" className="text-sm font-medium text-destructive empty:hidden">
        {failed}
      </p>
      <div className="flex items-center justify-between gap-3 max-sm:flex-col-reverse max-sm:items-stretch">
        {back ? (
          <Button type="button" variant="ghost" onClick={() => go(back)} className="max-sm:h-11">
            <ArrowLeft aria-hidden="true" />
            {LINK_COPY.back}
          </Button>
        ) : (
          <span className="meta">{LINK_COPY.saveLaterHint}</span>
        )}
        <Button type={back ? "button" : "submit"} size="lg" disabled={busy} onClick={back ? toSign : undefined} className="max-sm:h-11">
          {busy ? LINK_COPY.sending : LINK_COPY.continue}
          <ArrowRight aria-hidden="true" />
        </Button>
      </div>
    </>
  );

  return (
    <ApplyFrame business={p.business} logoUrl={p.logoUrl} current={step} stops={OWNER_STOPS} title={LINK_COPY.ownerTitle} intro={p.intro}>
      {step === 1 ? (
        <form ref={formRef} key="home" method="post" onSubmit={onHome} noValidate aria-labelledby="apply-step-title" className={CARD}>
          <StepCard current={1} total={TOTAL} title={LINK_COPY.ownerStepDetails} lead={LINK_COPY.ownerDetailsLead} titleRef={titleRef}>
            <HomeFields prefix="o" legend={APPLY_COPY.homeTitle} values={home} errors={errors} boxed={false} />
            {nav(null)}
          </StepCard>
        </form>
      ) : step === 2 ? (
        <section aria-labelledby="apply-step-title" className={CARD}>
          <StepCard current={2} total={TOTAL} title={LINK_COPY.ownerStepNumbers} lead={LINK_COPY.ownerNumbersLead} titleRef={titleRef}>
            <SecureDetails details={p.details} owner />
            {p.documents.length > 0 && (
              <ul aria-label={LINK_COPY.ownerDocuments} className="flex flex-col gap-3">
                {p.documents.map((item) => (
                  <DocumentItem key={item.requestId} item={item} />
                ))}
              </ul>
            )}
            <div className="flex flex-col gap-5">{nav(1)}</div>
          </StepCard>
        </section>
      ) : (
        <SignStep
          titleRef={titleRef}
          heading={p.heading}
          document={p.document}
          certification={p.certification}
          boxes={p.boxes}
          disclosure={p.disclosure}
          today={p.today}
          shown={p.shown}
          waiting={reloading}
          identity={p.identity}
          step={3}
          total={TOTAL}
          onBack={() => go(2)}
          onChanged={() => reload(() => router.refresh())}
        />
      )}
      <PortalFooter
        line={p.footer.line}
        privacyUrl={p.footer.privacyUrl}
        preferences={onRecord}
        held={[]}
        onSaved={(sent) => setOnRecord((was) => recordAfterSave(sent, was))}
        canClose={false}
        closed={false}
        onClosed={() => {}}
      />
    </ApplyFrame>
  );
}

/**
 * EN908 (I2): an owner's end state, one plain line: signed (with what they signed under it), the file closed, or no longer a 20%+ owner.
 * Never a box to tick, so nothing can be agreed on a file they can no longer sign. The footer is the portal's (no Close my file).
 */
export function OwnerDone({ business, logoUrl, phone, line, footer, children }: {
  business: string;
  logoUrl: string | null;
  phone: string | null;
  line: string;
  footer: OwnerStepsProps["footer"];
  children?: ReactNode;
}) {
  const [onRecord, setOnRecord] = useState<OnRecordChoices>(footer.preferences);
  return (
    <>
      <BusinessBar business={business} phone={phone} logoUrl={logoUrl} />
      <main className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-8 py-12 [overflow-wrap:anywhere] max-md:gap-6 max-md:px-4 max-md:py-6">
        <div className="flex flex-col gap-3">
          <h1 className="font-heading text-[2.75rem] leading-[3.25rem] font-medium tracking-[-0.025em] text-balance max-md:text-[2rem] max-md:leading-10">
            {LINK_COPY.ownerTitle}
          </h1>
          <p className="max-w-[38rem] text-lg leading-7 max-md:text-base max-md:leading-6">{line}</p>
        </div>
        {children}
        <PortalFooter
          line={footer.line}
          privacyUrl={footer.privacyUrl}
          preferences={onRecord}
          held={[]}
          onSaved={(sent) => setOnRecord((was) => recordAfterSave(sent, was))}
          canClose={false}
          closed={false}
          onClosed={() => {}}
        />
      </main>
    </>
  );
}
