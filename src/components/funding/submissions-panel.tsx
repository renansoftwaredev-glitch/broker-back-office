"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { type Disclosure, type OfferRow, SubmissionOffers } from "@/components/funding/offer-form";
import { PackageDialog } from "@/components/funding/package-dialog";
import { type MessageNames, type StipRow, StipsList } from "@/components/funding/stips-list";
import { FormError, SelectField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { setSubmissionStatus } from "@/lib/actions/offers";
import { withdrawSubmission } from "@/lib/actions/submissions";
import { CLOSED_STATUSES } from "@/lib/funding/deal-facts";
import { DECISION_STATUSES, DECLINE_CODE_WORDS, DECLINE_CODES, OFF_LINK_STATUSES, OFFER_WORDS } from "@/lib/funding/offers";
import { channelWords, PACKAGE_WORDS, type PackageAnswer, type PackageDocument, SUBMISSION_STATUS_WORDS, statusWords, WITHDRAWABLE } from "@/lib/funding/submissions";

export type SubmissionRow = {
  id: number;
  lender: string;
  product: string;
  channel: string;
  status: string;
  packaged: string; // when, in the client's time zone
  sent: string | null;
  // a packaged submission's package; F2-2b: `unsigned` names the 20%+ owners with no signed application copy on the deal, or null
  pack: { documents: PackageDocument[]; missing: string[]; unsigned: string | null } | null;
  // Task 25
  decline: string | null; // the decline's reason, in words
  clocks: string[]; // submit to decision and offer to funded, in whole days
  stips: StipRow[];
  offers: OfferRow[];
};

// The deal's send log (Funding Tasks 24 and 25, spec §5.4, §5.6): each submission's lender, product, status and channel in words, with when
// it was packaged and sent. A packaged one opens its package; one whose status allows it can be withdrawn (FR46: final, kept on record).
// A sent one shows its clocks and records the lender's answer, its conditions (stips) and its offers. `offers` false: the offers show
// elsewhere (the funding deal page's Offers phase, F1-6a). `label`: a bare list of that name with no heading, for one lender's row or the
// other submissions on the funding deal page (fix round 1, EN654 (f)).
export function SubmissionsPanel({ business, answers, canOpen, rows, disclosures, names, offers = true, label, press }: {
  business: string;
  answers: PackageAnswer[];
  canOpen: boolean;
  rows: SubmissionRow[];
  disclosures: Disclosure[]; // the deal's stored lender disclosures, for an offer's disclosure gate
  names: MessageNames; // for the messages to the client
  offers?: boolean;
  label?: string;
  press?: readonly number[]; // the conditions the deal page's Missing press asks (EN747, N4)
}) {
  if (label)
    return (
      <ul aria-label={label} className="flex flex-col gap-3">
        {rows.map((row) => (
          <SubmissionItem key={row.id} row={row} business={business} answers={answers} canOpen={canOpen} disclosures={disclosures} names={names} offers={offers} press={press} />
        ))}
      </ul>
    );
  return (
    <div className="flex flex-col gap-3">
      <h3 className="font-medium">{PACKAGE_WORDS.heading}</h3>
      {rows.length === 0 ? (
        <p className="meta">{PACKAGE_WORDS.empty}</p>
      ) : (
        <ul aria-label={PACKAGE_WORDS.heading} className="flex flex-col gap-3">
          {rows.map((row) => (
            <SubmissionItem key={row.id} row={row} business={business} answers={answers} canOpen={canOpen} disclosures={disclosures} names={names} offers={offers} press={press} />
          ))}
        </ul>
      )}
    </div>
  );
}

function SubmissionItem({ row, business, answers, canOpen, disclosures, names, offers, press }: {
  row: SubmissionRow;
  business: string;
  answers: PackageAnswer[];
  canOpen: boolean;
  disclosures: Disclosure[];
  names: MessageNames;
  offers: boolean;
  press?: readonly number[];
}) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const statusRef = useRef<HTMLParagraphElement>(null);
  // the line stays while the row's package or form goes away with the refresh, so focus moves to it
  const done = (text: string) => {
    setMessage(text);
    statusRef.current?.focus();
    router.refresh();
  };
  const line = [statusWords(row.status), channelWords(row.channel), `Package made ${row.packaged}`, ...(row.sent ? [`Sent ${row.sent}`] : [])].join(" · ");
  const open = row.sent !== null && !CLOSED_STATUSES.includes(row.status); // FR46: a final answer takes nothing more
  return (
    <li className="flex flex-col gap-2 rounded-md border p-3 text-sm">
      <h4 className="font-medium break-words">{`${row.lender}: ${row.product}`}</h4>
      <p>{line}</p>
      {row.decline && <p>{`${OFFER_WORDS.declined}: ${row.decline}`}</p>}
      {row.clocks.length > 0 && <p className="meta">{row.clocks.join(" · ")}</p>}
      {row.status === "packaged" && row.pack && (
        <Collapsible flat title={PACKAGE_WORDS.open} id={`package-${row.id}`}>
          <PackageDialog
            submission={{ id: row.id, lender: row.lender, product: row.product, channel: row.channel }}
            business={business}
            answers={answers}
            documents={row.pack.documents}
            missing={row.pack.missing}
            unsigned={row.pack.unsigned}
            canOpen={canOpen}
            onSent={done}
          />
        </Collapsible>
      )}
      {open && (
        <Collapsible flat title={OFFER_WORDS.answer}>
          <AnswerForm id={row.id} lender={row.lender} onDone={() => done(OFFER_WORDS.answerSaved)} />
        </Collapsible>
      )}
      {WITHDRAWABLE.includes(row.status) && (
        <Collapsible flat title={PACKAGE_WORDS.withdraw}>
          <WithdrawForm id={row.id} lender={row.lender} onDone={() => done(PACKAGE_WORDS.withdrawn)} />
        </Collapsible>
      )}
      <p ref={statusRef} role="status" tabIndex={-1} className="min-h-5">
        {message}
      </p>
      {row.sent !== null && (
        <div className="flex flex-col gap-4 border-t pt-3">
          <StipsList submissionId={row.id} stips={row.stips} names={names} open={open} press={press} />
          {offers && (
            <SubmissionOffers
              submissionId={row.id}
              lender={row.lender}
              offers={row.offers}
              disclosures={disclosures}
              names={names}
              open={open}
              offLink={OFF_LINK_STATUSES.includes(row.status)}
            />
          )}
        </div>
      )}
    </li>
  );
}

// The lender's answer on a sent submission: a decline needs its reason; accepted waits for the client's choice on the link (FR47).
function AnswerForm({ id, lender, onDone }: { id: number; lender: string; onDone: () => void }) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const close = useCloseCollapsible();
  const p = `answer-${id}-`;
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const status = String(data.get(`${p}status`) ?? "") as (typeof DECISION_STATUSES)[number];
    const code = String(data.get(`${p}decline`) ?? "");
    if (!(await submit(() => setSubmissionStatus({ submission_id: id, status, decline_code: (code || null) as (typeof DECLINE_CODES)[number] | null })))) return;
    close();
    onDone();
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label={OFFER_WORDS.answerLabel} id={`${p}status`} defaultValue="acknowledged" error={fieldErrors.status ?? null}>
          {DECISION_STATUSES.map((s) => (
            <option key={s} value={s}>
              {SUBMISSION_STATUS_WORDS[s]}
            </option>
          ))}
        </SelectField>
        <SelectField label={OFFER_WORDS.declineLabel} id={`${p}decline`} defaultValue="" error={fieldErrors.decline_code ?? null}>
          <option value="">{OFFER_WORDS.declineNone}</option>
          {DECLINE_CODES.map((c) => (
            <option key={c} value={c}>
              {DECLINE_CODE_WORDS[c]}
            </option>
          ))}
        </SelectField>
      </div>
      <FormError id={`${p}error`} message={Object.keys(fieldErrors).length > 0 ? null : error} />
      <div>
        <Button type="submit" disabled={busy} aria-label={`${OFFER_WORDS.saveAnswer}: ${lender}`}>
          {OFFER_WORDS.saveAnswer}
        </Button>
      </div>
    </form>
  );
}

function WithdrawForm({ id, lender, onDone }: { id: number; lender: string; onDone: () => void }) {
  const { busy, error, submit } = useSubmit();
  const close = useCloseCollapsible();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!(await submit(() => withdrawSubmission({ submission_id: id })))) return;
    close();
    onDone();
  }
  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-2">
      <p>{PACKAGE_WORDS.withdrawHint}</p>
      <FormError id={`withdraw-${id}-error`} message={error} />
      <div>
        <Button type="submit" variant="outline" disabled={busy} aria-label={`${PACKAGE_WORDS.withdrawButton}: ${lender}`}>
          {PACKAGE_WORDS.withdrawButton}
        </Button>
      </div>
    </form>
  );
}
