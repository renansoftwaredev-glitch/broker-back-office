"use client";

import { Eye, Hourglass, Lock, Phone } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { cn } from "cn";
import { Modal, openModal } from "@/components/calendars/shared";
import { Collapsible } from "@/components/collapsible";
import { LinkShownOnce } from "@/components/funding/link-panel";
import { type Disclosure, OfferForm, type OfferRow, type PayableAdvance, PublishForm } from "@/components/funding/offer-form";
import type { MessageNames } from "@/components/funding/stips-list";
import { FormError, TextAreaField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { type ChipTone, chipClass } from "@/components/ui/chip";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import { recordOfferChoice, undoOfferChoice } from "@/lib/actions/offers";
import { dayWords } from "@/lib/format";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { MONEY_WORDS } from "@/lib/funding/money";
import { OFFER_WORDS as W } from "@/lib/funding/offers";
import { renderTemplate } from "@/lib/funding/templates";
import { money } from "@/lib/funding/headline";
import { type CardRow, offerCardRows } from "@/components/funding/deal/offer-rows";

export type CardSubmission = {
  id: number;
  lender: string;
  product: string;
  open: boolean; // sent and still taking answers
  offLink: boolean; // declined or withdrawn: its offers left the client's link
  offers: OfferRow[];
};


// The offers side by side (spec §17.1 phase 5; F1-6a, the new figures F1-6b): one card per offer, the lender's net to the client as the
// large number, then each figure the lender states (offer-rows.ts: a number over the lender's own words, "as stated"), Total cost
// (computed) with its cost per $1, and one line for what the lender leaves out; for money-grant holders only, the locked rows Our fee, as
// agreed and Our commission (`money`, absent for anyone else). An offer not on the client's link yet is dashed, with Edit the figures and
// Publish to the client (an attached lender disclosure is optional, EN642, and named on the card when there is one). Under the cards, the
// most cash and the lowest total cost; Record an offer, per submission still taking answers. Three across at 1440 px, stacked on a phone.
// Publishing shows the client's new link here once, with the message to send. F2-2a (F-2 spec §9.2): on a published offer the client can
// still choose, Record the client's choice (after a call); a choice staff recorded says who and when, with Undo until the lender accepts.
export function OfferCards({ submissions, disclosures, names, first, money: moneyRows, comparison, advances = [] }: {
  submissions: CardSubmission[];
  disclosures: Disclosure[];
  names: MessageNames;
  first: string;
  money: Record<number, CardRow[]> | null; // by offer id; null: the person has no money grant, so nothing of it reaches the page
  comparison: string | null; // "Most cash: Harbor, $58,800 · Lowest total cost: Pinecrest, $0.18 per $1"
  advances?: PayableAdvance[]; // F2-D: the deal's advances an offer can pay off (the form's Which advance it pays off)
}) {
  const [made, setMade] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const who = first || "the client";
  const published = (done: { link: string | null; unsent: string | null }) => {
    if (done.link) setMade(done.link);
    setStatus(done.unsent ?? W.publishedDone);
  };
  const message = (url: string) => renderTemplate("offer_ready", { first_name: names.firstName || "there", business: names.business, link: url }).body;
  // the offers on the client's link first, then the ones waiting
  const cards = submissions
    .flatMap((s) => s.offers.map((offer, i) => ({ s, offer, label: s.offers.length > 1 ? `${s.lender}, offer ${i + 1}` : s.lender })))
    .toSorted((a, b) => Number(b.offer.published) - Number(a.offer.published));
  const recording = submissions.filter((s) => s.open);

  return (
    <div className="flex flex-col gap-4">
      {made && <LinkShownOnce path={made} message={message} />}
      <p role="status" className="text-sm empty:hidden">
        {status}
      </p>
      {cards.length === 0 ? (
        <p className="rounded-lg border border-dashed bg-surface-2 px-4 py-3 text-sm">{W.offersEmpty}</p>
      ) : (
        <ul aria-label="Offers" className="grid grid-cols-3 items-start gap-4 max-xl:grid-cols-2 max-md:grid-cols-1">
          {cards.map(({ s, offer, label }) => (
            <OfferCard
              key={offer.id}
              first={first}
              label={label}
              product={s.product}
              offer={offer}
              offLink={s.offLink}
              open={s.open}
              submissionId={s.id}
              who={who}
              disclosures={disclosures}
              onPublished={published}
              money={moneyRows?.[offer.id] ?? null}
              advances={advances}
            />
          ))}
        </ul>
      )}
      <p className="max-w-[80ch] text-sm">{[...(comparison ? [comparison] : []), "Fee and commission rows show only to people with money access."].join(" · ")}</p>
      <p className="meta max-w-[80ch]">{W.computedHint}</p>
      {recording.length > 0 && (
        <div className="flex flex-col gap-2">
          {recording.map((s) => (
            <Collapsible key={s.id} flat title={`${W.addOffer}: ${s.lender}`}>
              <OfferForm submissionId={s.id} offer={null} advances={advances} />
            </Collapsible>
          ))}
        </div>
      )}
    </div>
  );
}

function OfferCard({ first, label, product, offer, offLink, open, submissionId, who, disclosures, onPublished, money: moneyRows, advances }: {
  first: string;
  label: string;
  product: string;
  offer: OfferRow;
  offLink: boolean;
  open: boolean;
  submissionId: number;
  who: string;
  disclosures: Disclosure[];
  onPublished: (done: { link: string | null; unsent: string | null }) => void;
  money: CardRow[] | null;
  advances: PayableAdvance[];
}) {
  const f = offer.figures;
  const waiting = !offer.published;
  const call = offer.call ?? null;
  const [words, tone]: [string, ChipTone] = waiting
    ? [W.draft, "warning"]
    : offLink
      ? ["Off the link: declined or withdrawn", "neutral"]
      : offer.choice === "accepted"
        ? [call ? W.choseOnCall : W.chose, "success"]
        : offer.choice === "declined"
          ? [call ? W.saidNoOnCall : W.turnedDown, "neutral"]
          : [`On ${who}'s link`, "success"];
  // the figures the lender states, then one line for the ones it does not (EN654 (i)); Total cost (computed) stays a row either way
  const { rows: stated, notStated } = offerCardRows({ ...NO_STATED, ...offer.stated, ...f });
  return (
    <li>
      <article
        aria-label={`Offer from ${label}`}
        className={cn("flex flex-col overflow-hidden rounded-xl border bg-card shadow-sm inset-shadow-edge", waiting && "border-dashed border-flow-line bg-surface-2 shadow-none")}
      >
        <div className="flex flex-col gap-1 px-4.5 pt-4 pb-2">
          <h3 className="text-base font-semibold break-words">{label}</h3>
          <span className="meta">{[product, ...(f.expires_on ? [`until ${dayWords(f.expires_on)}`] : [])].join(" · ")}</span>
          {/* a chip whose words may wrap (200% text), so it never runs past the card */}
          <span data-slot="chip" className={cn(chipClass(tone), "h-auto min-h-6 self-start py-0.5 whitespace-normal")}>
            {waiting ? <Hourglass aria-hidden="true" /> : call ? <Phone aria-hidden="true" /> : <Eye aria-hidden="true" />}
            {words}
          </span>
        </div>
        <dl className="flex flex-col">
          <div className="border-b px-4.5 pt-3 pb-4">
            <dt className="text-[0.8125rem] font-semibold text-success">{MONEY_WORDS.net}</dt>
            <dd className={cn("font-heading text-[2.75rem] leading-[3.125rem] font-semibold tracking-[-0.025em] tabular-nums max-md:text-[2.25rem] max-md:leading-[2.75rem]", waiting ? "text-muted-foreground" : "text-success")}>
              {f.net_disbursed_cents === null ? LINK_COPY.notStated : money(f.net_disbursed_cents)}
            </dd>
          </div>
          {stated.map((row) => (
            <Row key={row.label} row={row} />
          ))}
        </dl>
        {notStated.length > 0 && <p className="meta px-4.5 pb-3">{`Not stated by the lender: ${notStated.join(", ")}.`}</p>}
        {moneyRows && (
          <dl aria-label="Money, for people with money access" className="flex flex-col border-t bg-surface-2 pb-1.5">
            {moneyRows.map((row) => (
              <Row key={row.label} row={row} locked />
            ))}
          </dl>
        )}
        {(offer.published || (waiting && open)) && (
          <div className="flex flex-col gap-2 border-t px-4.5 pt-3 pb-4 text-[0.8125rem]">
            {offer.published && (
              <p className="meta">{offer.disclosure ? `${W.disclosure}: ${offer.disclosure}` : offer.reason ? `${W.noDisclosure}: ${offer.reason}` : W.noDisclosure}</p>
            )}
            {/* fix round 1 (EN883, I2): who recorded a choice from a call and when, by Undo this choice; an address wraps anywhere */}
            {offer.published && call && <p className="meta [overflow-wrap:anywhere]">{W.recordedBy.replace("{by}", call.by).replace("{on}", call.on)}</p>}
            {offer.published && offer.choiceAction && <ClientChoice offerId={offer.id} label={label} first={first} action={offer.choiceAction} />}
            {waiting && open && (
              <>
                <Collapsible flat title={W.editOffer} label={`${W.editOffer}: ${label}`}>
                  <OfferForm submissionId={submissionId} offer={offer} advances={advances} />
                </Collapsible>
                <Collapsible flat title={W.publish} label={`${W.publish}: ${label}`}>
                  <PublishForm offerId={offer.id} disclosures={disclosures} onPublished={onPublished} />
                </Collapsible>
              </>
            )}
          </div>
        )}
      </article>
    </li>
  );
}

// F2-2a (F-2 spec §9.2): the client decided on a call. Record the client's choice opens a dialog, "What did Dana decide?": chose this offer
// or said no to it, and what they said and when (staff only, 300 characters); Save the choice records it (offer_choice_record), with its
// activity. Undo takes back a choice staff recorded, until the lender's acceptance. The page reads again; the line under says what happened.
function ClientChoice({ offerId, label, first, action }: { offerId: number; label: string; first: string; action: "record" | "undo" }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const p = `choice-${offerId}-`;

  async function onRecord(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const choice = String(data.get(`${p}choice`) ?? "") as "accepted" | "declined";
    if (!(await submit(() => recordOfferChoice({ offer_id: offerId, choice, note: String(data.get(`${p}note`) ?? "") })))) return;
    dialog.current?.close();
    setStatus(W.choiceSaved);
    router.refresh();
  }
  async function onUndo() {
    if (!(await submit(() => undoOfferChoice({ offer_id: offerId })))) return;
    setStatus(W.choiceUndone);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      {action === "undo" ? (
        <div>
          {/* the name starts with the words shown (WCAG 2.5.3) and says which offer, as each card's Edit the figures does */}
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onUndo} aria-label={`${W.undoChoice}: ${label}`} className="max-md:h-11">
            {W.undoChoice}
          </Button>
        </div>
      ) : (
        <div>
          <Button type="button" variant="outline" size="sm" onClick={() => openModal(dialog)} aria-label={`${W.recordChoice}: ${label}`} className="max-md:h-11">
            {W.recordChoice}
          </Button>
        </div>
      )}
      {action === "record" && (
        <Modal dialog={dialog} title={W.choiceTitle.replace("{first}", first || "the client")} sub={label} busy={busy}>
          <form ref={formRef} method="post" onSubmit={onRecord} onKeyDown={stopEnterSubmit} noValidate className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
            <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={fieldErrors.choice ? `${p}choice-error` : undefined}>
              <legend className="sr-only">{W.choiceTitle.replace("{first}", first || "the client")}</legend>
              {(
                [
                  ["accepted", W.choseThis],
                  ["declined", W.saidNo],
                ] as const
              ).map(([value, words]) => (
                <label
                  key={value}
                  className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md border px-4 text-sm has-checked:border-primary has-checked:ring-1 has-checked:ring-primary"
                >
                  <input type="radio" name={`${p}choice`} value={value} className="size-4" />
                  {words}
                </label>
              ))}
              <FormError id={`${p}choice-error`} message={fieldErrors.choice ?? null} />
            </fieldset>
            <TextAreaField label={W.choiceNote} id={`${p}note`} maxLength={300} hint={W.choiceNoteHint} error={fieldErrors.note ?? null} />
            <FormError id={`${p}error`} message={fieldErrors.choice || fieldErrors.note ? null : error} />
            <div className="flex flex-wrap gap-3 max-md:flex-col">
              <Button type="submit" disabled={busy} className="max-md:h-11">
                {W.saveChoice}
              </Button>
              <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()} className="max-md:h-11">
                Cancel
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {/* what happened, said politely (never hidden while empty, so it is announced); a refusal of Undo in its place */}
      <p role="status" className={cn("text-sm", action === "undo" && error && "text-destructive")}>
        {action === "undo" ? (error ?? status) : status}
      </p>
    </div>
  );
}

// The lender's figures the new columns hold (F1-2b), "not stated" while an older offer row has none
const NO_STATED = { lender_fees_cents: null, payoff_cents: null, term_text: null, factor_rate: null, apr_bp: null, apr_basis: null, holdback_bp: null };

// One figure: its label, the value (a figure never breaks inside; a lender's long words wrap within the right part) and, under it, the
// lender's own words "as stated" or the terms a computed row rests on. `locked`: a money row (a lock, for money-grant holders only).
function Row({ row, locked = false }: { row: CardRow; locked?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-4.5 py-1.5 text-sm first-of-type:pt-3">
      <dt className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
        {locked && <Lock aria-hidden="true" className="size-3.5 shrink-0" />}
        {row.label}
      </dt>
      <dd className="flex max-w-[60%] shrink-0 flex-col items-end text-right">
        <span className="font-medium break-words tabular-nums">{row.value}</span>
        {row.asStated && <span className="meta break-words">{row.asStated}</span>}
      </dd>
    </div>
  );
}
