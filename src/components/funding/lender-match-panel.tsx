"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { Collapsible } from "@/components/collapsible";
import { LenderStatusText } from "@/components/funding/lender-form";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { checkPackage, packageSubmission } from "@/lib/actions/submissions";
import { MATCH_WORDS, type MatchRow, PACKAGE_CHANNEL_LABELS, PACKAGE_CHANNELS, type PackageChannel } from "@/lib/funding/submissions";

const box = "size-4 shrink-0 accent-primary";
const choice = "inline-flex min-h-8 items-center gap-2 text-sm";

// The lenders this funding deal fits, by each lender's stated rules (Funding Task 24, spec §5.4; Task 20's matchLenders): Fits (the
// criteria met), Unknown (what is missing) and Excluded (the reason), each in words, with every lender's standing (FR37(b)) and the rules
// this page cannot check (FR44). A lender files can go to (active, with a signed agreement) gets "Package for …"; a stacking situation
// shows its sentence and needs "I acknowledge". After a decline, the next lenders that fit.
export function LenderMatchPanel({ opportunityId, product, card, rows, next }: { opportunityId: number; product: string | null; card: boolean; rows: MatchRow[]; next: string[] | null }) {
  const groups = [
    [MATCH_WORDS.fits, rows.filter((r) => r.result.kind === "fits")],
    [MATCH_WORDS.unknown, rows.filter((r) => r.result.kind === "unknown")],
    [MATCH_WORDS.excluded, rows.filter((r) => r.result.kind === "excluded")],
  ] as const;
  return (
    <div className="flex flex-col gap-4">
      <h3 className="font-medium">{MATCH_WORDS.heading}</h3>
      <p className="meta">{MATCH_WORDS.lead}</p>
      {next && (
        <div className="flex flex-col gap-1 text-sm">
          <h4 className="font-medium">{MATCH_WORDS.next}</h4>
          {next.length === 0 ? <p>{MATCH_WORDS.nextNone}</p> : <ul className="list-disc pl-5">{next.map((name) => <li key={name}>{name}</li>)}</ul>}
        </div>
      )}
      {groups.map(([heading, list]) => (
        <section key={heading} aria-label={`${heading}: lenders`} className="flex flex-col gap-2">
          <h4 className="text-sm font-medium">{heading}</h4>
          {list.length === 0 ? (
            <p className="meta">{MATCH_WORDS.none}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {list.map((row) => (
                <MatchItem key={row.lenderId} row={row} opportunityId={opportunityId} product={product} card={card} />
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}

function MatchItem({ row, opportunityId, product, card }: { row: MatchRow; opportunityId: number; product: string | null; card: boolean }) {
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
      {offer && (
        <Collapsible flat title={`Package for ${row.name}`}>
          {product === null ? <p>{MATCH_WORDS.noProduct}</p> : <PackageForm row={row} opportunityId={opportunityId} product={product} card={card} onPackaged={packaged} />}
        </Collapsible>
      )}
      <p ref={statusRef} role="status" tabIndex={-1} className="min-h-5">
        {message}
      </p>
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
