"use client";

import { useRouter } from "next/navigation";
import { Fragment, type FormEvent, useState } from "react";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { LinkShownOnce } from "@/components/funding/link-panel";
import type { MessageNames } from "@/components/funding/stips-list";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { type OfferInput, publishOffer, saveOffer } from "@/lib/actions/offers";
import { dollarsText, toCents } from "@/lib/money";
import { money } from "@/lib/funding/headline";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { MONEY_WORDS } from "@/lib/funding/money";
import { comparisonRows, EVERY_WORDS, figuresDoNotAddUp, NO_DISCLOSURE_CHOICES, NO_DISCLOSURE_WORDS, OFFER_WORDS as W, type OfferFigures, PAYMENT_EVERY, type StatedFigures } from "@/lib/funding/offers";
import { renderTemplate } from "@/lib/funding/templates";

// F1-6b (§17.6 R5, §18.2): the lender's own figures as numbers, beside its words in `figures`. F2-D: the advance on the deal's list it pays
// off (none before F2-D, or none picked)
export type StatedNumbers = Pick<StatedFigures, "lender_fees_cents" | "factor_rate" | "holdback_bp" | "term_text"> & {
  payoff_cents: number | null;
  apr_bp: number | null;
  apr_basis: string | null;
  payoff_advance_id?: number | null;
};
/** F2-D (F-2 spec §7.2): an advance on the deal's list an offer can pay off, as the form's Which advance it pays off lists it. */
export type PayableAdvance = { id: number; lender_name: string; balance_cents: number | null };
export type OfferRow = {
  id: number;
  figures: OfferFigures;
  stated?: StatedNumbers;
  published: boolean;
  choice: string | null; // the client's, on the link or recorded by staff after a call
  call?: { by: string; on: string } | null; // F2-2a: a choice staff recorded after a call: who recorded it and the day
  choiceAction?: "record" | "undo" | null; // F2-2a: what the offer's card offers for the client's choice (choiceAction)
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
                {comparisonRows([offer.figures], W.figuresDoNotAddUp, MONEY_WORDS.net, W.payoff).map((row) => (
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

// The form's fields: the offers columns as the lender states them (null is blank, "not stated"). F2-2a (F-2 spec §9.2): What the lender
// offers, open, in the order a client reads an offer; the rest folded under More from the lender, the lender's own words last. Fix round 1
// (EN883, I1): each figure's hint says what it means in plain words, for the co-owner who fills this form.
const MONEY = [
  ["amount", "Amount", "amount_cents", "What the lender offers, before its fees."],
  ["lender_fees", "Lender fees", "lender_fees_cents", "What the lender keeps out of the amount."],
  ["payoff", W.payoff, "payoff_cents", "What this offer pays to close an advance the business already has."], // C566 (1): the staff screens' one name
  // F2-1, EN868: the cash after the fees and the payoff, which the total cost takes off the payback; Mark funded's words (fix round 1)
  ["net_disbursed", MONEY_WORDS.net, "net_disbursed_cents", MONEY_WORDS.netHint],
  ["total_repayment", "Total payback", "total_repayment_cents", "Everything the business pays back. A cash advance may call it the purchased amount."],
  ["payment", "Payment amount", "payment_cents", "One payment, as the lender states it."],
] as const;
const percentText = (bp: number | null | undefined) => (bp == null ? "" : String(bp / 100));
// In the lender's words: the term as stated (F1-2b), then the lender's text for its rate, holdback, fees, paying early and collateral
const WORDS = [
  ["rate_text", "Rate or factor, as stated", 2000],
  ["holdback_text", "Holdback, as stated", 2000],
  ["fees_text", "Fees, as stated", 2000],
  ["prepayment_text", "Paying early, as stated", 2000],
  ["collateral_text", "Collateral or lien (UCC), as stated", 2000],
] as const;
// the folded fields: a refusal on one opens the fold, so the field in error shows and takes focus
const FOLDED = ["factor_rate", "apr", "apr_basis", "holdback_percent", "personal_guarantee", "term_text", ...WORDS.map(([name]) => name)];
// fix round 1 (EN883, M8): a group's heading reads as a heading, not as a field's label, with room above it
const GROUP = "mt-2 flex min-w-0 flex-col gap-3";
const LEGEND = "mb-2 text-base font-semibold";

// F2-D (F-2 spec §7.2, Minor 9): with advances on the deal's list, Which advance it pays off picks one (blank: none, or one not listed) and its
// balance fills the payoff, which stays editable; an offer paying off two picks the larger, types the total and marks the other paid off.
export function OfferForm({ submissionId, offer, advances = [] }: { submissionId: number; offer: OfferRow | null; advances?: PayableAdvance[] }) {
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
      payment_every: text("payment_every") as OfferInput["payment_every"],
      fees_text: text("fees_text"),
      prepayment_text: text("prepayment_text"),
      personal_guarantee: text("personal_guarantee") as "yes" | "no" | "",
      collateral_text: text("collateral_text"),
      holdback_text: text("holdback_text"),
      rate_text: text("rate_text"),
      expires_on: text("expires_on"),
      lender_fees: text("lender_fees"),
      payoff: text("payoff"),
      ...(data.has(`${p}payoff_advance`) && { payoff_advance: text("payoff_advance") }), // only when the form lists advances (F2-D)
      term_text: text("term_text"),
      factor_rate: text("factor_rate"),
      apr: text("apr"),
      apr_basis: text("apr_basis") as "stated" | "estimate" | "",
      holdback_percent: text("holdback_percent"),
    };
    const saved = await submit(() => saveOffer(input));
    if (!saved) return;
    if (!offer) {
      form.reset();
      setWarn(false);
    }
    router.refresh();
    // EN944 (3): the offer is saved; when the answer did not move with it, the form stays open (emptied, so nothing is saved twice) to say so
    if (saved.note) return setStatus(saved.note);
    setStatus(W.saved);
    close();
  }

  const net = field("net_disbursed");
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} onChange={(event) => setWarn(figuresDoNotAddUp(typed(event.currentTarget)))} noValidate className="flex flex-col gap-4">
      <p className="meta">{W.figuresHint}</p>
      <fieldset className={GROUP}>
        <legend className={LEGEND}>{W.lenderOffers}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {MONEY.map(([name, label, column, hint]) =>
            name === "payoff" && advances.length > 0 ? (
              <Fragment key={name}>
                <SelectField
                  label={W.payoffWhich}
                  {...field("payoff_advance")}
                  defaultValue={n?.payoff_advance_id == null ? "" : String(n.payoff_advance_id)}
                  hint={W.payoffWhichHint}
                  onChange={(event) => {
                    // the picked advance's balance fills the payoff; the form's own change then works out the warning from it
                    const balance = advances.find((a) => String(a.id) === event.currentTarget.value)?.balance_cents ?? null;
                    const payoff = event.currentTarget.form?.elements.namedItem(`${p}payoff`);
                    if (balance !== null && payoff instanceof HTMLInputElement) payoff.value = dollarsText(balance);
                  }}
                >
                  <option value="">{W.payoffWhichNone}</option>
                  {advances.map((a) => (
                    <option key={a.id} value={a.id}>
                      {`${a.balance_cents === null ? "Balance not given" : money(a.balance_cents)} · ${a.lender_name}`}
                    </option>
                  ))}
                </SelectField>
                <TextField label={label} inputMode="decimal" {...field(name)} defaultValue={dollarsText(f?.[column] ?? null)} hint={hint} />
              </Fragment>
            ) : name !== "net_disbursed" ? (
              <TextField key={name} label={label} inputMode="decimal" {...field(name)} defaultValue={dollarsText(f?.[column] ?? null)} hint={hint} />
            ) : (
              <div key={name} className="flex flex-col gap-1">
                {/* C566 (2): the field is described by the warning under it too (after its error and hint) */}
                <TextField
                  label={label}
                  inputMode="decimal"
                  {...net}
                  defaultValue={dollarsText(f?.[column] ?? null)}
                  hint={hint}
                  aria-describedby={[net.error ? `${net.id}-error` : null, `${net.id}-hint`, `${net.id}-warning`].filter(Boolean).join(" ")}
                />
                {/* the warning under the net, said politely as the figures change (EN876); its line stays while empty, so nothing moves */}
                <p id={`${net.id}-warning`} role="status" className="min-h-5 text-sm text-warning">
                  {warn ? W.figuresDoNotAddUp : ""}
                </p>
              </div>
            ),
          )}
          <SelectField label={W.howOften} {...field("payment_every")} defaultValue={f?.payment_every ?? ""}>
            <option value="">Not stated</option>
            {PAYMENT_EVERY.map((every) => (
              <option key={every} value={every}>
                {EVERY_WORDS[every]}
              </option>
            ))}
          </SelectField>
          <TextField label="Term in months" inputMode="numeric" {...field("term_months")} defaultValue={f?.term_months?.toString() ?? ""} />
          <TextField label="Offer expires on" type="date" {...field("expires_on")} defaultValue={f?.expires_on ?? ""} />
        </div>
      </fieldset>
      <Collapsible flat title={W.moreFromLender} open={FOLDED.some((name) => fieldErrors[name]) || undefined}>
        <div className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label="Factor rate" inputMode="decimal" {...field("factor_rate")} defaultValue={n?.factor_rate == null ? "" : String(n.factor_rate)} hint="What is paid back for each $1: 1.35 means $1.35 back for each $1. Like 1.35." />
            <TextField label="APR" inputMode="decimal" {...field("apr")} defaultValue={percentText(n?.apr_bp)} hint="The yearly rate, only as the lender states it. Like 45.99 for 45.99%." />
            <SelectField label={W.aprCalls} {...field("apr_basis")} defaultValue={n?.apr_basis ?? ""}>
              <option value="">Not stated</option>
              <option value="stated">APR</option>
              <option value="estimate">An APR estimate</option>
            </SelectField>
            <TextField label="Holdback" inputMode="decimal" {...field("holdback_percent")} defaultValue={percentText(n?.holdback_bp)} hint="The share of daily card sales the lender takes. Like 12.5 for 12.5%." />
            <SelectField
              label="Personal guarantee"
              {...field("personal_guarantee")}
              hint="Whether the owner is personally on the hook if the business does not pay."
              defaultValue={f?.personal_guarantee === true ? "yes" : f?.personal_guarantee === false ? "no" : ""}>
              <option value="">Not stated</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </SelectField>
          </div>
          <fieldset className={GROUP}>
            <legend className={LEGEND}>{W.lenderWords}</legend>
            <TextField label="Term, as the lender states it" {...field("term_text")} defaultValue={n?.term_text ?? ""} maxLength={60} hint="Like 140 business days" />
            {WORDS.map(([name, label, max]) => (
              <TextField key={name} label={label} {...field(name)} defaultValue={f?.[name] ?? ""} maxLength={max} />
            ))}
          </fieldset>
        </div>
      </Collapsible>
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
