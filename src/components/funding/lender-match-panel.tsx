"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { LenderStatusText } from "@/components/funding/lender-form";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip, type ChipTone } from "@/components/ui/chip";
import { useSubmit } from "@/components/use-submit";
import { checkPackage, packageSubmission } from "@/lib/actions/submissions";
import { channelWords, JOINED_WORDS, MATCH_WORDS, type MatchRow, PACKAGE_CHANNEL_LABELS, PACKAGE_CHANNELS, type PackageChannel, statusWords } from "@/lib/funding/submissions";

const box = "size-4 shrink-0 accent-primary";
const choice = "inline-flex min-h-8 items-center gap-2 text-sm";

// The lenders this funding deal fits, by each lender's stated rules (Funding Task 24, spec §5.4; Task 20's matchLenders), in look C
// (F1-6a, spec §17.1 phase 4): the lenders you have joined (active, with a signed agreement) ranked, the ones that fit first with the reasons
// in words, the ones that do not as "Out: …", each with its newest submission's status as a chip and its channel; the rules this page cannot
// check (FR44) under each. A joined lender this deal may fit gets "Package for …"; a stacking situation shows its sentence and needs
// "I acknowledge". Each lender's submissions on this deal fold into its row under one disclosure (Send the package while packaged, else
// Answer, conditions, withdraw: fix round 1, EN654 (f)); the submissions of a lender no longer in the list follow it as "Other
// submissions". The lenders not joined yet wait folded under the list with their standing and how to join (FR37(b)). After a decline,
// the next lenders that fit.
export type LenderAnswer = { status: string; channel: string; clock: string | null; decline: string | null; openStips: number };
export type LenderSubmissions = { node: ReactNode; packaged: boolean };

export function LenderMatchPanel({ opportunityId, product, card, rows, next, answers = {}, programsHref = null, submissions = {}, otherSubmissions = null }: {
  opportunityId: number;
  product: string | null;
  card: boolean;
  rows: MatchRow[];
  next: string[] | null;
  answers?: Record<number, LenderAnswer>; // each lender's newest submission on this deal
  programsHref?: string | null; // the program hub, where the lenders not joined yet are joined
  submissions?: Record<number, LenderSubmissions>; // each joined lender's submissions on this deal (the deal page's)
  otherSubmissions?: ReactNode; // the submissions of lenders no longer in the list
}) {
  const joined = rows.filter((r) => r.canSubmit);
  const others = rows.filter((r) => !r.canSubmit);
  let rank = 0;
  return (
    <div className="flex flex-col gap-3">
      <p className="meta">{MATCH_WORDS.lead}</p>
      {next && (
        <div className="flex flex-col gap-1 text-sm">
          <h4 className="font-medium">{MATCH_WORDS.next}</h4>
          {next.length === 0 ? <p>{MATCH_WORDS.nextNone}</p> : <ul className="list-disc pl-5">{next.map((name) => <li key={name}>{name}</li>)}</ul>}
        </div>
      )}
      {joined.length === 0 ? (
        <p className="rounded-lg border bg-card px-4 py-3 text-sm">{JOINED_WORDS.none}</p>
      ) : (
        <ol aria-label={JOINED_WORDS.list} className="flex flex-col rounded-lg border bg-card shadow-xs">
          {joined.map((row) => (
            <MatchItem
              key={row.lenderId}
              row={row}
              rank={row.result.kind === "fits" ? ++rank : null}
              answer={answers[row.lenderId] ?? null}
              submissions={submissions[row.lenderId] ?? null}
              opportunityId={opportunityId}
              product={product}
              card={card}
            />
          ))}
        </ol>
      )}
      {otherSubmissions && (
        <section aria-labelledby="other-submissions" className="flex flex-col gap-2">
          <h4 id="other-submissions" className="text-sm font-medium">
            {JOINED_WORDS.otherSubmissions}
          </h4>
          <p className="meta">{JOINED_WORDS.otherLead}</p>
          {otherSubmissions}
        </section>
      )}
      <p className="meta flex flex-wrap gap-x-2">
        <span>{JOINED_WORDS.only}</span>
        {programsHref && (
          <AppLink href={programsHref} className="text-foreground">
            {JOINED_WORDS.programs}
          </AppLink>
        )}
      </p>
      {others.length > 0 && (
        <Collapsible flat title={JOINED_WORDS.others(others.length)}>
          <ul aria-label={JOINED_WORDS.others(others.length)} className="flex flex-col gap-3">
            {others.map((row) => (
              <OtherItem key={row.lenderId} row={row} />
            ))}
          </ul>
        </Collapsible>
      )}
    </div>
  );
}

const ANSWER_TONE: Record<string, ChipTone> = {
  packaged: "info",
  submitted: "info",
  acknowledged: "info",
  in_underwriting: "info",
  stips_requested: "warning",
  offer: "success",
  accepted: "success",
  funded: "success",
  declined: "danger",
  withdrawn: "neutral",
};

function MatchItem({ row, rank, answer, submissions, opportunityId, product, card }: {
  row: MatchRow;
  rank: number | null;
  answer: LenderAnswer | null;
  submissions: LenderSubmissions | null;
  opportunityId: number;
  product: string | null;
  card: boolean;
}) {
  const router = useRouter();
  const { result } = row;
  const [message, setMessage] = useState("");
  const statusRef = useRef<HTMLParagraphElement>(null);
  // the item stays while its form goes away with the refresh (the lender now has an open submission), so focus moves to this line
  const packaged = () => {
    setMessage(MATCH_WORDS.packaged);
    statusRef.current?.focus();
    router.refresh();
  };
  // a package is offered to a lender files can go to, that this deal may fit, with no open submission and no decline here
  const offer = row.canSubmit && result.kind !== "excluded" && row.openStatus === null && !row.declined;
  const why =
    result.kind === "fits"
      ? result.met.join(" · ")
      : result.kind === "excluded"
        ? `${JOINED_WORDS.out}: ${result.reason}`
        : result.missing.length > 0
          ? `${MATCH_WORDS.missing}: ${result.missing.join("; ")}`
          : MATCH_WORDS.onlyUnchecked;
  const chip = answer
    ? answer.status === "declined" && answer.decline
      ? `${statusWords("declined")}: ${answer.decline}`
      : [statusWords(answer.status), ...(answer.openStips > 0 ? [JOINED_WORDS.openConditions(answer.openStips)] : [])].join(" · ")
    : (row.openStatus ?? (row.declined ? statusWords("declined") : JOINED_WORDS.notSent));
  const open = submissions?.packaged ? JOINED_WORDS.send : JOINED_WORDS.answer;
  return (
    <li className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 border-t px-4 py-3 text-sm first:border-t-0 max-md:grid-cols-[1.5rem_minmax(0,1fr)] max-md:gap-x-3">
      <span aria-hidden="true" className={`pt-0.5 text-center font-heading text-xl leading-6 font-semibold ${rank === null ? "text-muted-foreground" : "text-success"}`}>
        {rank ?? "–"}
      </span>
      <div className="min-w-0">
        <span className="font-semibold break-words">{row.name}</span>
        <p className="meta">
          {result.kind === "fits" && <span className="sr-only">{`${MATCH_WORDS.fits}, rank ${rank}: `}</span>}
          {why}
        </p>
        {result.kind !== "excluded" && row.notChecked.length > 0 && (
          <ul className="meta mt-1 list-disc pl-5">
            {row.notChecked.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-col items-end gap-1 text-right text-xs text-muted-foreground max-md:col-start-2 max-md:flex-row max-md:flex-wrap max-md:items-center max-md:text-left">
        <Chip tone={answer ? (ANSWER_TONE[answer.status] ?? "neutral") : "neutral"}>{chip}</Chip>
        {answer && <span>{[channelWords(answer.channel), ...(answer.clock ? [answer.clock] : [])].join(" · ")}</span>}
      </div>
      <div className="col-start-2 col-end-4 flex flex-col gap-1 empty:hidden max-md:col-end-3">
        {row.declined && answer?.status !== "declined" && <p>{MATCH_WORDS.declined}</p>}
        {offer && (
          <Collapsible flat title={`Package for ${row.name}`}>
            {product === null ? <p>{MATCH_WORDS.noProduct}</p> : <PackageForm row={row} opportunityId={opportunityId} product={product} card={card} onPackaged={packaged} />}
          </Collapsible>
        )}
        {submissions && (
          <Collapsible flat title={open} label={`${open}: ${row.name}`}>
            {submissions.node}
          </Collapsible>
        )}
        <p ref={statusRef} role="status" tabIndex={-1}>
          {message}
        </p>
      </div>
    </li>
  );
}

// A lender not joined yet: its standing and how to join, why it fits or not, and a submission it still has here; never a package (FR45).
function OtherItem({ row }: { row: MatchRow }) {
  const { result } = row;
  return (
    <li className="flex flex-col gap-1 rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-medium break-words">{row.name}</span>
        <LenderStatusText status={row.status} hasActiveAgreement={row.hasActiveAgreement} joinHref={row.joinHref} />
      </div>
      {result.kind === "fits" && <Lines label={MATCH_WORDS.meets} lines={result.met} />}
      {result.kind === "excluded" && <p>{result.reason}</p>}
      {result.kind === "unknown" && (result.missing.length > 0 ? <Lines label={MATCH_WORDS.missing} lines={result.missing} /> : <p>{MATCH_WORDS.onlyUnchecked}</p>)}
      {result.kind !== "excluded" && row.notChecked.length > 0 && (
        <ul className="meta list-disc pl-5">
          {row.notChecked.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {row.declined && <p>{MATCH_WORDS.declined}</p>}
      {row.openStatus && <p>{`${MATCH_WORDS.open}: ${row.openStatus}`}</p>}
    </li>
  );
}

function Lines({ label, lines }: { label: string; lines: string[] }) {
  return (
    <p>{`${label}: ${lines.join("; ")}`}</p>
  );
}

// The package form: how it goes (the lender's own channel first), the card issuer for a card, and the stacking acknowledgement when the
// stacking line shows. It runs the check first and lists what is missing; only a passing check packages. The database checks both again:
// a refusal shows its own message (CR022).
function PackageForm({ row, opportunityId, product, card, onPackaged }: { row: MatchRow; opportunityId: number; product: string; card: boolean; onPackaged: () => void }) {
  const id = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [problems, setProblems] = useState<string[]>([]);
  const [ackError, setAckError] = useState<string | null>(null);
  const problemsRef = useRef<HTMLDivElement>(null);
  const ackRef = useRef<HTMLInputElement>(null);
  // The list takes focus once React has put it on the page. A requestAnimationFrame from the submit handler could run before React
  // commits the update (its scheduler posts the work as a task, and a frame may come first), and then there was nothing to focus yet: the
  // e2e failure of Task 24 and the Task 25 gate, reproduced by delaying the scheduler.
  useEffect(() => {
    if (problems.length > 0) problemsRef.current?.focus();
  }, [problems]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const ack = data.get(`${id}-ack`) === "on";
    setProblems([]);
    setAckError(null);
    if (row.stacking && !ack) {
      setAckError(MATCH_WORDS.ackNeeded);
      ackRef.current?.focus();
      return;
    }
    const target = { opportunity_id: opportunityId, lender_id: row.lenderId, product, issuer: card ? String(data.get(`${id}-issuer`) ?? "") : null, card };
    const check = await submit(() => checkPackage(target));
    if (!check) return;
    if (!check.ok) {
      setProblems(check.problems.map((p) => p.message));
      return;
    }
    const channel = String(data.get(`${id}-channel`) ?? "portal") as PackageChannel;
    if (await submit(() => packageSubmission({ ...target, channel, stacking_ack: ack }))) onPackaged();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <p>{`Product: ${product}`}</p>
      <fieldset className="flex flex-col gap-1">
        <legend className="text-sm font-medium">{MATCH_WORDS.channel}</legend>
        {PACKAGE_CHANNELS.map((channel) => (
          <label key={channel} className={choice}>
            <input type="radio" name={`${id}-channel`} value={channel} defaultChecked={channel === row.channel} className={box} />
            {PACKAGE_CHANNEL_LABELS[channel]}
          </label>
        ))}
      </fieldset>
      {card && <TextField label={MATCH_WORDS.issuer} id={`${id}-issuer`} maxLength={120} hint={MATCH_WORDS.issuerHint} error={fieldErrors.issuer} />}
      {row.stacking && (
        <div className="flex flex-col gap-1">
          <p>{`${MATCH_WORDS.stacking}: ${row.stacking}`}</p>
          <label className={choice}>
            <input
              ref={ackRef}
              type="checkbox"
              name={`${id}-ack`}
              aria-invalid={ackError ? true : undefined}
              aria-describedby={ackError ? `${id}-ack-error` : undefined}
              className={box}
            />
            {MATCH_WORDS.acknowledge}
          </label>
          <FormError id={`${id}-ack-error`} message={ackError} />
        </div>
      )}
      {problems.length > 0 && (
        <div ref={problemsRef} tabIndex={-1} role="alert" className="flex flex-col gap-1 text-destructive">
          <p>{MATCH_WORDS.checkFailed}</p>
          <ul className="list-disc pl-5">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      <FormError id={`${id}-error`} message={error && !fieldErrors.issuer ? error : null} />
      <div>
        <Button type="submit" disabled={busy}>
          {MATCH_WORDS.make}
        </Button>
      </div>
    </form>
  );
}
