"use client";

import { Eye, Hourglass } from "lucide-react";
import { useState } from "react";
import { cn } from "cn";
import { Collapsible } from "@/components/collapsible";
import { LinkShownOnce } from "@/components/funding/link-panel";
import { type Disclosure, OfferForm, type OfferRow, PublishForm } from "@/components/funding/offer-form";
import type { MessageNames } from "@/components/funding/stips-list";
import { type ChipTone, chipClass } from "@/components/ui/chip";
import { dayWords } from "@/lib/format";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { comparisonRows, OFFER_WORDS as W } from "@/lib/funding/offers";
import { renderTemplate } from "@/lib/funding/templates";
import { money } from "@/lib/funding/headline";

export type CardSubmission = {
  id: number;
  lender: string;
  product: string;
  open: boolean; // sent and still taking answers
  offLink: boolean; // declined or withdrawn: its offers left the client's link
  offers: OfferRow[];
};

// The rows under the large number: every figure the lender states and the computed total cost, in the order a client reads an offer. The
// net (the large number) and the expiry (in the card's head) are not repeated.
const HIDDEN: readonly string[] = [LINK_COPY.figureNetDisbursed, LINK_COPY.figureExpires];
// The page's one money style (fix round 1, EN654 (h)): "$60,000" for a whole amount, cents only when there are some. The figures come
// from offers.ts's rows as text, so its whole dollars lose their ".00" here.
const whole = (value: string) => value.replace(/(\$\d[\d,]*)\.00(?!\d)/g, "$1");
const lower = (label: string) => label.charAt(0).toLowerCase() + label.slice(1);

// The offers side by side (spec §17.1 phase 5, on today's offer fields, F1-6a): one card per offer, the lender's net to the client as the
// large number, then each figure as the lender states it ("not stated" when it does not) and Total cost (computed). An offer not on the
// client's link yet is dashed, with Edit the figures and Publish to the client (an attached lender disclosure is optional, EN642, and
// named on the card when there is one). Record an offer, per submission still taking answers, sits under the cards. Three across at
// 1440 px, stacked on a phone. Publishing shows the client's new link here once, with the message to send.
export function OfferCards({ submissions, disclosures, names, first }: { submissions: CardSubmission[]; disclosures: Disclosure[]; names: MessageNames; first: string }) {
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
            <OfferCard key={offer.id} label={label} product={s.product} offer={offer} offLink={s.offLink} open={s.open} submissionId={s.id} who={who} disclosures={disclosures} onPublished={published} />
          ))}
        </ul>
      )}
      <p className="meta max-w-[80ch]">{W.computedHint}</p>
      {recording.length > 0 && (
        <div className="flex flex-col gap-2">
          {recording.map((s) => (
            <Collapsible key={s.id} flat title={`${W.addOffer}: ${s.lender}`}>
              <OfferForm submissionId={s.id} offer={null} />
            </Collapsible>
          ))}
        </div>
      )}
    </div>
  );
}

function OfferCard({ label, product, offer, offLink, open, submissionId, who, disclosures, onPublished }: {
  label: string;
  product: string;
  offer: OfferRow;
  offLink: boolean;
  open: boolean;
  submissionId: number;
  who: string;
  disclosures: Disclosure[];
  onPublished: (done: { link: string | null; unsent: string | null }) => void;
}) {
  const f = offer.figures;
  const waiting = !offer.published;
  const [words, tone]: [string, ChipTone] = waiting
    ? [W.draft, "warning"]
    : offLink
      ? ["Off the link: declined or withdrawn", "neutral"]
      : offer.choice === "accepted"
        ? [W.chose, "success"]
        : offer.choice === "declined"
          ? [W.turnedDown, "neutral"]
          : [`On ${who}'s link`, "success"];
  // the figures the lender states, then one line for the ones it does not (EN654 (i)); Total cost (computed) stays a row either way
  const rows = comparisonRows([f]).filter((r) => !HIDDEN.includes(r.label));
  const stated = rows.filter((r) => r.computed || r.values[0] !== LINK_COPY.notStated);
  const notStated = rows.filter((r) => !r.computed && r.values[0] === LINK_COPY.notStated).map((r) => lower(r.label));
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
            {waiting ? <Hourglass aria-hidden="true" /> : <Eye aria-hidden="true" />}
            {words}
          </span>
        </div>
        <dl className="flex flex-col">
          <div className="border-b px-4.5 pt-3 pb-4">
            <dt className="text-[0.8125rem] font-semibold text-success">Net to client</dt>
            <dd className={cn("font-heading text-[2.75rem] leading-[3.125rem] font-semibold tracking-[-0.025em] tabular-nums max-md:text-[2.25rem] max-md:leading-[2.75rem]", waiting ? "text-muted-foreground" : "text-success")}>
              {f.net_disbursed_cents === null ? LINK_COPY.notStated : money(f.net_disbursed_cents)}
            </dd>
          </div>
          {stated.map((row) => (
            <div key={row.label} className="flex items-baseline justify-between gap-4 px-4.5 py-1.5 text-sm first-of-type:pt-3 last:pb-3">
              <dt className="min-w-0 text-muted-foreground">{row.label}</dt>
              {/* a figure never breaks inside; a lender's long words wrap within the right part */}
              <dd className="max-w-[60%] shrink-0 text-right font-medium break-words tabular-nums">{whole(row.values[0] ?? LINK_COPY.notComputed)}</dd>
            </div>
          ))}
        </dl>
        {notStated.length > 0 && <p className="meta px-4.5 pb-3">{`Not stated by the lender: ${notStated.join(", ")}.`}</p>}
        {(offer.published || (waiting && open)) && (
          <div className="flex flex-col gap-2 border-t px-4.5 pt-3 pb-4 text-[0.8125rem]">
            {offer.published && (
              <p className="meta">{offer.disclosure ? `${W.disclosure}: ${offer.disclosure}` : offer.reason ? `${W.noDisclosure}: ${offer.reason}` : W.noDisclosure}</p>
            )}
            {waiting && open && (
              <>
                <Collapsible flat title={W.editOffer} label={`${W.editOffer}: ${label}`}>
                  <OfferForm submissionId={submissionId} offer={offer} />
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
