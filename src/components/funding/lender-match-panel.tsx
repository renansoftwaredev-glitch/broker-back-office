"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState, useTransition } from "react";
import { AppLink } from "@/components/app-link";
import { openModal } from "@/components/calendars/shared";
import { Collapsible } from "@/components/collapsible";
import type { ConsentContext } from "@/components/funding/consent-ask";
import { LenderStatusText } from "@/components/funding/lender-form";
import { PackageLendersDialog } from "@/components/funding/package-lenders-dialog";
import { Button } from "@/components/ui/button";
import { Chip, type ChipTone } from "@/components/ui/chip";
import { OFFER_WORDS } from "@/lib/funding/offers";
import { channelWords, JOINED_WORDS, MATCH_WORDS, type MatchRow, SEND_WORDS, sendable, statusWords } from "@/lib/funding/submissions";

const box = "size-4 shrink-0 accent-primary";
const choice = "inline-flex min-h-8 items-center gap-2 text-sm";

// Focus is nowhere the person put it: on the page itself, or still in the closed dialog (its opener had gone, so the browser left it there).
const focusLost = (dialog: HTMLDialogElement | null) => {
  const at = document.activeElement;
  return !at || at === document.body || !!dialog?.contains(at);
};
// ...then it goes to the bar or, once that has gone too, to the heading of the phase the panel sits in
function focusBack(dialog: HTMLDialogElement | null, bar: HTMLElement | null, root: HTMLElement | null) {
  if (focusLost(dialog)) (bar ?? root?.closest("section")?.querySelector<HTMLElement>("h2[tabindex], h3[tabindex]"))?.focus();
}

// F2-2b: Open the package from the several-lenders dialog's result: the package's own disclosure (the submission's, in the lender's row)
// and every one it sits in open, its summary focused. The row reads the new package in with the refresh, which the button waits for.
function openPackage(submissionId: number) {
  const target = document.getElementById(`package-${submissionId}`);
  if (!(target instanceof HTMLDetailsElement)) return;
  for (let d: HTMLDetailsElement | null = target; d; d = d.parentElement?.closest("details") ?? null) d.open = true;
  const summary = target.querySelector("summary");
  summary?.scrollIntoView({ block: "center" });
  summary?.focus();
}

// The lenders this funding deal fits, by each lender's stated rules (Funding Task 24, spec §5.4; Task 20's matchLenders), in look C
// (F1-6a, spec §17.1 phase 4): the lenders you have joined (active, with a signed agreement) ranked, the ones that fit first with the reasons
// in words, the ones that do not as "Out: …", each with its newest submission's status as a chip and its channel; the rules this page cannot
// check (FR44) under each. F2-2b (F-2 spec §9.3): a joined lender this deal may fit gets a Send to box, and the bar under the list packages
// every ticked lender in one press (PackageLendersDialog: the channels, one stacking tick, then the result). Each lender's submissions on
// this deal fold into its row under one disclosure (Send the package while packaged, else Answer, conditions, withdraw: fix round 1, EN654
// (f)); the submissions of a lender no longer in the list follow it as "Other submissions". The lenders not joined yet wait folded under
// the list with their standing and how to join (FR37(b)). After a decline, the next lenders that fit.
export type LenderAnswer = { status: string; channel: string; clock: string | null; decline: string | null; openStips: number };
// offer (F2-J, ruling EN941, 3): Record an offer's form on its newest submission still taking answers, shown on the row itself; null: none
export type LenderSubmissions = { node: ReactNode; packaged: boolean; offer?: ReactNode };

export function LenderMatchPanel({ opportunityId, product, card, rows, next, answers = {}, programsHref = null, submissions = {}, otherSubmissions = null, unsigned = null, ask = null }: {
  opportunityId: number;
  product: string | null;
  card: boolean;
  rows: MatchRow[];
  next: string[] | null;
  answers?: Record<number, LenderAnswer>; // each lender's newest submission on this deal
  programsHref?: string | null; // the program hub, where the lenders not joined yet are joined
  submissions?: Record<number, LenderSubmissions>; // each joined lender's submissions on this deal (the deal page's)
  otherSubmissions?: ReactNode; // the submissions of lenders no longer in the list
  unsigned?: string | null; // F2-C2 (§9.3): the 20%+ owners who have not signed, in words, for the several-lenders dialog
  ask?: ConsentContext | null; // F2-H: who "Ask Dana to allow these lenders" asks, and how
}) {
  const router = useRouter();
  const joined = rows.filter((r) => r.canSubmit);
  const others = rows.filter((r) => !r.canSubmit);
  const offered = product === null ? [] : joined.filter(sendable);
  const [picked, setPicked] = useState<ReadonlySet<number>>(() => new Set());
  const ticked = offered.filter((r) => picked.has(r.lenderId));
  // the lenders of the press under way (keyed, so each press starts a fresh dialog), or null while none is
  const [press, setPress] = useState<{ key: number; rows: MatchRow[] } | null>(null);
  const [refreshing, startRefresh] = useTransition();
  const dialog = useRef<HTMLDialogElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (press) openModal(dialog);
  }, [press]);
  const pick = (lenderId: number, on: boolean) =>
    setPicked((set) => {
      const next = new Set(set);
      if (on) next.add(lenderId);
      else next.delete(lenderId);
      return next;
    });
  const packaged = (lenderIds: number[]) => {
    setPicked((set) => new Set([...set].filter((id) => !lenderIds.includes(id))));
    startRefresh(() => router.refresh());
  };
  const opened = (submissionId: number) => {
    dialog.current?.close();
    openPackage(submissionId);
  };
  // a closed dialog gives focus back to the bar's button; once that has gone (nothing ticked now), to the bar itself, after the page has
  // read the new packages in; fix round 1 (EN890, M4): when every lender left was packaged, the bar goes too, so to the heading of the
  // phase the panel sits in
  const refocus = useRef(false);
  const closed = () => {
    setPress(null);
    if (!focusLost(dialog.current)) return; // Open the package, or the bar's own button, has it
    if (refreshing) refocus.current = true;
    else focusBack(dialog.current, bar.current, root.current);
  };
  useEffect(() => {
    if (refreshing || !refocus.current) return;
    refocus.current = false;
    focusBack(dialog.current, bar.current, root.current);
  }, [refreshing]);
  let rank = 0;
  return (
    <div ref={root} className="flex flex-col gap-3">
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
              pick={offered.includes(row) ? { on: picked.has(row.lenderId), set: (on) => pick(row.lenderId, on) } : null}
            />
          ))}
        </ol>
      )}
      {product === null && joined.some(sendable) && <p className="text-sm">{MATCH_WORDS.noProduct}</p>}
      {offered.length > 0 && (
        <div ref={bar} tabIndex={-1} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border bg-card px-4 py-3 text-sm shadow-xs">
          {ticked.length === 0 ? (
            <p className="meta">{SEND_WORDS.pick}</p>
          ) : (
            <>
              <p className="min-w-0 break-words">{SEND_WORDS.goesTo(ticked.map((r) => r.name))}</p>
              <Button type="button" onClick={() => setPress({ key: (press?.key ?? 0) + 1, rows: ticked })} className="max-md:h-11 max-md:w-full">
                {SEND_WORDS.press(ticked.length)}
              </Button>
            </>
          )}
        </div>
      )}
      {press && product !== null && (
        <PackageLendersDialog
          key={press.key}
          dialog={dialog}
          opportunityId={opportunityId}
          product={product}
          card={card}
          rows={press.rows}
          unsigned={unsigned}
          ask={ask}
          refreshing={refreshing}
          onPackaged={packaged}
          onOpen={opened}
          onClose={closed}
        />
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

// `pick`: the row's Send to box (a lender a package can go to, on a deal with its product), or null
function MatchItem({ row, rank, answer, submissions, pick }: {
  row: MatchRow;
  rank: number | null;
  answer: LenderAnswer | null;
  submissions: LenderSubmissions | null;
  pick: { on: boolean; set: (on: boolean) => void } | null;
}) {
  const { result } = row;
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
        {pick && (
          <label className={choice}>
            <input type="checkbox" checked={pick.on} onChange={(e) => pick.set(e.currentTarget.checked)} aria-label={`${SEND_WORDS.sendTo} ${row.name}`} className={box} />
            {SEND_WORDS.sendTo}
          </label>
        )}
        {submissions?.offer && (
          <Collapsible flat title={OFFER_WORDS.addOffer} label={`${OFFER_WORDS.addOffer}: ${row.name}`}>
            {submissions.offer}
          </Collapsible>
        )}
        {submissions && (
          <Collapsible flat title={open} label={`${open}: ${row.name}`}>
            {submissions.node}
          </Collapsible>
        )}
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
