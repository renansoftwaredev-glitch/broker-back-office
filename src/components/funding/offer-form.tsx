"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { LinkShownOnce } from "@/components/funding/link-panel";
import type { MessageNames } from "@/components/funding/stips-list";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { type OfferInput, publishOffer, saveOffer } from "@/lib/actions/offers";
import { dollarsText, toCents } from "@/lib/money";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { MONEY_WORDS } from "@/lib/funding/money";
import { comparisonRows, figuresDoNotAddUp, NO_DISCLOSURE_CHOICES, NO_DISCLOSURE_WORDS, OFFER_WORDS as W, type OfferFigures, type StatedFigures } from "@/lib/funding/offers";
import { renderTemplate } from "@/lib/funding/templates";

// F1-6b (§17.6 R5, §18.2): the lender's own figures as numbers, beside its words in `figures`
export type StatedNumbers = Pick<StatedFigures, "lender_fees_cents" | "factor_rate" | "holdback_bp" | "term_text"> & { payoff_cents: number | null; apr_bp: number | null; apr_basis: string | null };
export type OfferRow = {
  id: number;
  figures: OfferFigures;
  stated?: StatedNumbers;
  basis_amount_cents: number | null;
  published: boolean;
  choice: string | null; // the client's, on the link
  disclosure: string | null; // the attached disclosure's file name
  reason: string | null; // why none is needed, in words
};
export type Disclosure = { id: number; file_name: string };

// offLink: the submission was declined or withdrawn, so its offers left the client's link (fix round 1, I1)
const state = (o: OfferRow, offLink: boolean) =>
  !o.published ? W.draft : offLink ? W.offLink : o.choice === "accepted" ? W.chose : o.choice === "declined" ? W.turnedDown : W.published;

// A sent submission's offers (Funding Task 25, spec §5.6): the lender's figures as stated, and while an offer is unpublished, its figures
// to edit and the disclosure gate to publish it. Publishing puts it on the client's link (a new link, shown once here, when none is open).
export function SubmissionOffers({ submissionId, lender, offers, disclosures, names, open, offLink }: {
  submissionId: number;
  lender: string;
  offers: OfferRow[];
  disclosures: Disclosure[]; // the deal's stored lender disclosures
  names: MessageNames;
  open: boolean; // the submission still takes answers
  offLink: boolean; // the submission was declined or withdrawn
}) {
  const [made, setMade] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const published = (done: { link: string | null; unsent: string | null }) => {
    if (done.link) setMade(done.link);
    setStatus(done.unsent ?? W.publishedDone); // the form goes away with the refresh; this line stays
  };
  const message = (url: string) => renderTemplate("offer_ready", { first_name: names.firstName || "there", business: names.business, link: url }).body;
  return (
    <div className="flex flex-col gap-2">
      <h5 className="font-medium">{W.offers}</h5>
      {made && <LinkShownOnce path={made} message={message} />}
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      {offers.length === 0 ? (
        <p className="meta">{W.offersEmpty}</p>
      ) : (
        <ul aria-label={`${W.offers}: ${lender}`} className="flex flex-col gap-3">
          {offers.map((offer, i) => (
            <li key={offer.id} className="flex flex-col gap-2 border-t pt-2 first:border-t-0 first:pt-0">
              <div className="flex flex-wrap justify-between gap-x-3">
                <span className="font-medium">{`Offer ${i + 1}`}</span>
                <span>{state(offer, offLink)}</span>
              </div>
              <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-4 gap-y-1">
                {comparisonRows([offer.figures], W.figuresDoNotAddUp, MONEY_WORDS.net).map((row) => (
                  <div key={row.label} className="contents">
                    <dt className="text-muted-foreground">{row.label}</dt>
                    <dd className="min-w-0 break-words">{row.values[0] ?? LINK_COPY.notComputed}</dd>
                  </div>
                ))}
              </dl>
              {offer.published && <p className="meta">{offer.disclosure ? `${W.disclosure}: ${offer.disclosure}` : `${W.noDisclosure}: ${offer.reason ?? ""}`}</p>}
              {!offer.published && open && (
                <>
                  <Collapsible flat title={`${W.editOffer}: offer ${i + 1}`}>
                    <OfferForm submissionId={submissionId} offer={offer} />
                  </Collapsible>
                  <Collapsible flat title={`${W.publish}: offer ${i + 1}`}>
                    <PublishForm offerId={offer.id} disclosures={disclosures} onPublished={published} />
                  </Collapsible>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && (
        <Collapsible flat title={W.addOffer}>
          <OfferForm submissionId={submissionId} offer={null} />
        </Collapsible>
      )}
    </div>
  );
}

// The form's fields: the offers columns as the lender states them (null is blank, "not stated").
const MONEY = [
  ["amount", "Amount", "amount_cents", "In dollars"],
  // F2-1, EN868: the cash after the fees and the payoff, which the total cost takes off the payback; Mark funded's words (fix round 1)
  ["net_disbursed", MONEY_WORDS.net, "net_disbursed_cents", MONEY_WORDS.netHint],
  ["total_repayment", "Total repayment or purchased amount", "total_repayment_cents", "In dollars"],
  ["payment", "Payment amount", "payment_cents", "In dollars"],
] as const;
// F1-6b (§17.6 R5): the lender's figures as numbers, each optional: blank is "not stated"
const STATED_MONEY = [
  ["lender_fees", "Lender fees", "lender_fees_cents"],
  ["payoff", "Pays off a current advance", "payoff_cents"],
] as const;
const percentText = (bp: number | null | undefined) => (bp == null ? "" : String(bp / 100));
const TEXT = [
  ["payment_frequency", "Payment frequency", 60],
  ["holdback_text", "Holdback, as stated", 2000],
  ["rate_text", "Rate or factor, as stated", 2000],
  ["fees_text", "Fees, as stated", 2000],
  ["prepayment_text", "Prepayment terms, as stated", 2000],
  ["collateral_text", "Collateral or UCC, as stated", 2000],
] as const;

export function OfferForm({ submissionId, offer }: { submissionId: number; offer: OfferRow | null }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const close = useCloseCollapsible();
  const [status, setStatus] = useState("");
  const p = offer ? `offer-${offer.id}-` : `offer-new-${submissionId}-`;
  const f = offer?.figures;
  const n = offer?.stated;
  const field = (name: string) => ({ id: `${p}${name}`, error: fieldErrors[name] ?? null });
  // F2-1 fix round 2 (EN876): the figures as typed, worked out as the cards work them out, for the warning under the net; a lender may
  // state its figures oddly, so the form never refuses them
  const [warn, setWarn] = useState(() => f !== undefined && figuresDoNotAddUp(f));
  const typed = (form: HTMLFormElement) => {
    const data = new FormData(form);
    const cents = (name: string) => toCents(String(data.get(`${p}${name}`) ?? "").trim().replace(/^\$/, "").replaceAll(",", ""));
    return { amount_cents: cents("amount"), lender_fees_cents: cents("lender_fees"), payoff_cents: cents("payoff"), net_disbursed_cents: cents("net_disbursed"), total_repayment_cents: cents("total_repayment") };
  };

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(`${p}${name}`) ?? "");
    const input: OfferInput = {
      submission_id: submissionId,
      ...(offer ? { id: offer.id } : {}),
      amount: text("amount"),
      net_disbursed: text("net_disbursed"),
      total_repayment: text("total_repayment"),
      term_months: text("term_months"),
      payment: text("payment"),
      payment_frequency: text("payment_frequency"),
      fees_text: text("fees_text"),
      prepayment_text: text("prepayment_text"),
      personal_guarantee: text("personal_guarantee") as "yes" | "no" | "",
      collateral_text: text("collateral_text"),
      holdback_text: text("holdback_text"),
      rate_text: text("rate_text"),
      expires_on: text("expires_on"),
      basis_amount: text("basis_amount"),
      lender_fees: text("lender_fees"),
      payoff: text("payoff"),
      term_text: text("term_text"),
      factor_rate: text("factor_rate"),
      apr: text("apr"),
      apr_basis: text("apr_basis") as "stated" | "estimate" | "",
      holdback_percent: text("holdback_percent"),
    };
    if (!(await submit(() => saveOffer(input)))) return;
    if (!offer) {
      form.reset();
      setWarn(false);
    }
    setStatus(W.saved);
    close();
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} onChange={(event) => setWarn(figuresDoNotAddUp(typed(event.currentTarget)))} noValidate className="flex flex-col gap-3">
      <p className="meta">{W.figuresHint}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {MONEY.map(([name, label, column, hint]) => {
          const input = <TextField key={name} label={label} inputMode="decimal" {...field(name)} defaultValue={dollarsText(f?.[column] ?? null)} hint={hint} />;
          return name !== "net_disbursed" ? (
            input
          ) : (
            <div key={name} className="flex flex-col gap-1">
              {input}
              {/* the warning under the net, said politely as the figures change (EN876) */}
              <p role="status" className="text-sm text-warning empty:hidden">
                {warn ? W.figuresDoNotAddUp : ""}
              </p>
            </div>
          );
        })}
        <TextField label="Term in months" inputMode="numeric" {...field("term_months")} defaultValue={f?.term_months?.toString() ?? ""} />
        <TextField label="Offer expires on" type="date" {...field("expires_on")} defaultValue={f?.expires_on ?? ""} />
        <SelectField label="Personal guarantee" {...field("personal_guarantee")} defaultValue={f?.personal_guarantee === true ? "yes" : f?.personal_guarantee === false ? "no" : ""}>
          <option value="">Not stated</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </SelectField>
        <TextField label={W.basis} inputMode="decimal" {...field("basis_amount")} defaultValue={dollarsText(offer?.basis_amount_cents ?? null)} hint={W.basisHint} />
        {STATED_MONEY.map(([name, label, column]) => (
          <TextField key={name} label={label} inputMode="decimal" {...field(name)} defaultValue={dollarsText(n?.[column] ?? null)} hint="In dollars" />
        ))}
        <TextField label="Term, as the lender states it" {...field("term_text")} defaultValue={n?.term_text ?? ""} maxLength={60} hint="Like 140 business days" />
        <TextField label="Factor rate" inputMode="decimal" {...field("factor_rate")} defaultValue={n?.factor_rate == null ? "" : String(n.factor_rate)} hint="From 1 to 10, like 1.35" />
        <TextField label="APR" inputMode="decimal" {...field("apr")} defaultValue={percentText(n?.apr_bp)} hint="As a percent, like 45.99" />
        <SelectField label="APR, as the lender gives it" {...field("apr_basis")} defaultValue={n?.apr_basis ?? ""}>
          <option value="">Not stated</option>
          <option value="stated">Stated by the lender</option>
          <option value="estimate">An estimate the lender gives</option>
        </SelectField>
        <TextField label="Holdback" inputMode="decimal" {...field("holdback_percent")} defaultValue={percentText(n?.holdback_bp)} hint="As a percent, like 12.5" />
      </div>
      {TEXT.map(([name, label, max]) => (
        <TextField key={name} label={label} {...field(name)} defaultValue={f?.[name] ?? ""} maxLength={max} />
      ))}
      <FormError id={`${p}error`} message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          {W.saveOffer}
        </Button>
      </div>
    </form>
  );
}

// Publishing (spec §5.6, EN642): the lender's disclosure attached when staff have it, or a reason none is needed, or neither (the lender
// sends its disclosure to the client). The database checks what is given (CR023 shows its message).
export function PublishForm({ offerId, disclosures, onPublished }: {
  offerId: number;
  disclosures: Disclosure[];
  onPublished: (done: { link: string | null; unsent: string | null }) => void;
}) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const close = useCloseCollapsible();
  const p = `publish-${offerId}-`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const document = String(data.get(`${p}disclosure`) ?? "");
    const reason = String(data.get(`${p}reason`) ?? "");
    const done = await submit(() =>
      publishOffer({
        offer_id: offerId,
        disclosure_document_id: document ? Number(document) : null,
        no_disclosure_reason: (reason || null) as (typeof NO_DISCLOSURE_CHOICES)[number] | null,
      }),
    );
    if (!done) return;
    onPublished(done);
    close();
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <p className="meta">{W.publishHint}</p>
      <SelectField label={W.disclosure} id={`${p}disclosure`} defaultValue="" error={fieldErrors.disclosure_document_id ?? null}>
        <option value="">{W.noDisclosure}</option>
        {disclosures.map((d) => (
          <option key={d.id} value={d.id}>
            {d.file_name}
          </option>
        ))}
      </SelectField>
      <SelectField label={W.reason} id={`${p}reason`} defaultValue="" error={fieldErrors.no_disclosure_reason ?? null}>
        <option value="">{W.noReason}</option>
        {NO_DISCLOSURE_CHOICES.map((r) => (
          <option key={r} value={r}>
            {NO_DISCLOSURE_WORDS[r]}
          </option>
        ))}
      </SelectField>
      <FormError id={`${p}error`} message={fieldErrors.no_disclosure_reason || fieldErrors.disclosure_document_id ? null : error} />
      <div>
        <Button type="submit" disabled={busy}>
          {W.publishButton}
        </Button>
      </div>
    </form>
  );
}
