"use client";

import { CircleAlert, CircleCheck, FileSearch, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { Modal, openModal } from "@/components/calendars/shared";
import type { FileState, ReviewCard, ReviewNumber } from "@/components/funding/deal/review";
import { StepUp } from "@/components/funding/step-up";
import { type VaultItem, VaultOpenDialog } from "@/components/funding/vault-open-dialog";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { confirmStatementFigure, readStatementAgain, readStatements } from "@/lib/actions/statements";
import type { ActionResult } from "@/lib/actions/result";
import { toCents } from "@/lib/money";

type Requested = { queued: number } | { stepUp: true };
type Reading = { title: string; files: string[]; run: () => Promise<ActionResult<Requested>> };

// Phase 3 Review on the reader (F1-6b, spec §16.1, §16.4, §16.5): Read statements and Read again (each a vault open: a fresh code when the
// sign-in code is older than 5 minutes, logged with the reason Review; Read again is one file per press, EN717), the files and their reads,
// the five cards with Confirm and Correct on each number (the browser sends the value, the note and the database time the page loaded,
// C455), and the "Check this" flags with Open page N (a normal logged vault open). The cards' words are worked out on the server (review.ts).
export function ReviewPanel({ opportunityId, files, cards, flags, seenAt }: {
  opportunityId: number;
  files: FileState[];
  cards: ReviewCard[];
  flags: { detail: string; open: { documentId: number; file: string; page: number } | null }[];
  seenAt: string | null; // C455: the newest read or discard time the page loaded, as the database wrote it
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [reading, setReading] = useState<Reading | null>(null);
  const [step, setStep] = useState<"ask" | "code">("ask");
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [opening, setOpening] = useState<VaultItem | null>(null);
  const unread = files.filter((f) => f.state === "unread");
  // F2-J (ruling EN941, 4): the numbers read and never confirmed, confirmed in one press as read (each its own confirm, in order; the first
  // refusal stops the rest and says which number)
  const toConfirm = seenAt === null ? [] : cards.flatMap((c) => c.numbers).filter((n) => n.state.kind === "check" && n.proposed !== null);
  const [confirming, setConfirming] = useState(false);
  const [allError, setAllError] = useState<string | null>(null);
  // EN944 (7): the numbers with Correct open; Confirm all waits for them, so a correction being typed is never confirmed as read
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const correcting = (key: string, on: boolean) =>
    setOpen((was) => {
      const next = new Set(was);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  async function confirmAll() {
    setConfirming(true);
    setAllError(null);
    let done = 0;
    try {
      for (const n of toConfirm) {
        const result = await confirmStatementFigure({ opportunity_id: opportunityId, key: n.key, value: n.proposed!, note: "", seen_at: seenAt! });
        if (!result.ok) {
          setAllError(`${n.label}: ${result.fieldErrors?.value ?? result.error}`);
          break;
        }
        done += 1;
      }
      if (done > 0) setStatus(`Confirmed ${done} ${done === 1 ? "number" : "numbers"} as read.`);
    } catch {
      setAllError("Could not reach the server. Check your connection and try again.");
    } finally {
      setConfirming(false);
      router.refresh();
    }
  }

  function start(next: Reading) {
    setReading(next);
    setStep("ask");
    setError(null);
    openModal(dialog);
  }
  async function read() {
    if (!reading) return;
    setBusy(true);
    setError(null);
    try {
      const result = await reading.run();
      if (!result.ok) return setError(result.error);
      if ("stepUp" in result.data) {
        setStep("code");
        setRound((n) => n + 1);
        return;
      }
      const n = result.data.queued;
      setStatus(`${n} ${n === 1 ? "statement is" : "statements are"} waiting to be read. The numbers show here once read, usually within a few minutes.`);
      dialog.current?.close();
      router.refresh();
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p role="status" className="text-sm empty:hidden">
        {status}
      </p>
      <section aria-labelledby="statement-files" className="flex flex-col gap-2 rounded-lg border bg-card p-5 shadow-xs max-md:p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 id="statement-files" className="font-heading text-lg leading-6 font-semibold">
            The statements
          </h3>
          {unread.length > 0 && (
            <Button
              type="button"
              className="max-md:h-11 max-md:w-full"
              onClick={() => start({ title: `Read ${unread.length} ${unread.length === 1 ? "statement" : "statements"}`, files: unread.map((f) => f.name), run: () => readStatements({ opportunity_id: opportunityId }) })}
            >
              <FileSearch aria-hidden="true" />
              Read statements
            </Button>
          )}
        </div>
        <ul aria-label="Bank statements on this deal" className="flex flex-col">
          {files.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t py-2 text-sm first:border-t-0">
              <span className="min-w-0 break-words">
                <span className="font-medium">{f.name}</span>
                <span className="meta block">{f.line}</span>
              </span>
              {(f.state === "read" || f.state === "failed") && f.readId !== null && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Read again: ${f.name}`}
                  className="max-md:h-11"
                  onClick={() => start({ title: `Read ${f.name} again`, files: [f.name], run: () => readStatementAgain({ read_id: f.readId! }) })}
                >
                  <RefreshCw aria-hidden="true" />
                  Read again
                </Button>
              )}
            </li>
          ))}
        </ul>
      </section>

      {toConfirm.length > 1 && (
        <div className="flex flex-col gap-2 rounded-lg border bg-card px-4 py-3 text-sm shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0">{`${toConfirm.length} numbers wait for your check. Correct any that are wrong, then confirm the rest at once.`}</p>
            <Button
              type="button"
              disabled={confirming || open.size > 0}
              aria-describedby={[allError ? "confirm-all-error" : null, open.size > 0 ? "confirm-all-wait" : null].filter(Boolean).join(" ") || undefined}
              onClick={() => void confirmAll()}
              className="max-md:h-11 max-md:w-full"
            >
              <CircleCheck aria-hidden="true" />
              Confirm all
            </Button>
          </div>
          {open.size > 0 && (
            <p id="confirm-all-wait" className="meta">
              Save or close the open correction first.
            </p>
          )}
          <FormError id="confirm-all-error" message={allError} />
        </div>
      )}
      <ul aria-label="What the statements say" className="grid grid-cols-3 items-start gap-3 max-xl:grid-cols-2 max-md:grid-cols-1">
        {cards.map((card) => (
          <li key={card.id} className="flex flex-col gap-3 rounded-lg border bg-card px-4 py-3.5 shadow-xs">
            <h3 className="font-heading text-lg leading-6 font-semibold">{card.title}</h3>
            {card.numbers.map((n) => (
              <FigureRow key={n.key} n={n} opportunityId={opportunityId} seenAt={seenAt} onCorrecting={(on) => correcting(n.key, on)} />
            ))}
          </li>
        ))}
      </ul>

      {flags.length > 0 && (
        <section aria-labelledby="check-this" className="flex flex-col gap-2 rounded-lg border bg-card p-5 shadow-xs max-md:p-4">
          <h3 id="check-this" className="font-heading text-lg leading-6 font-semibold">
            Check this
          </h3>
          <ul className="flex flex-col">
            {flags.map((f, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t py-2 text-sm first:border-t-0">
                <span className="flex min-w-0 items-start gap-2 break-words">
                  <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
                  {f.detail}
                </span>
                {f.open && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`Open page ${f.open.page} of ${f.open.file}`}
                    className="max-md:h-11"
                    onClick={() => setOpening({ kind: "document", id: f.open!.documentId, name: `${f.open!.file}, page ${f.open!.page}`, defaultReason: "review" })}
                  >
                    {`Open page ${f.open.page}`}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <Modal dialog={dialog} title={reading?.title ?? "Read statements"} busy={busy}>
        {reading && step === "ask" && (
          <div className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
            <ul className="list-disc pl-5 text-sm">
              {reading.files.map((name) => (
                <li key={name} className="break-words">
                  {name}
                </li>
              ))}
            </ul>
            <p className="meta">Each file is opened from the vault to be read. Every open is recorded with your name, the reason (Review) and the time.</p>
            <FormError id="read-error" message={error} />
            <div className="flex justify-end gap-2 max-md:flex-col-reverse">
              <Button type="button" variant="outline" disabled={busy} className="max-md:h-11" onClick={() => dialog.current?.close()}>
                Cancel
              </Button>
              <Button type="button" disabled={busy} className="max-md:h-11" onClick={() => void read()}>
                Read
              </Button>
            </div>
          </div>
        )}
        {reading && step === "code" && (
          <div className="px-5 pb-5 max-md:px-4">
            <StepUp key={round} onVerified={() => void read()} onCancel={() => dialog.current?.close()} />
          </div>
        )}
      </Modal>
      {opening && <VaultOpenDialog item={opening} onClose={() => setOpening(null)} />}
    </div>
  );
}

// One number with its source pages and its state, Confirm (the proposal as it is) and Correct (another value, with a note). Task F1-10 fix
// round 1 (EN745, I3): a number back for a check shows what the statements give now beside the value confirmed then, with Confirm (the
// statements' number) and Keep (the value kept, with its note, stamped against the new read; offered only when it differs), so
// Review is never left with only Correct to press and a stale correction is never stamped unseen.
// Fix round 2 (EN747, N2): each button names the number it takes ("Confirm $84,200", "Keep $82,000"), its name starting with those words.
function FigureRow({ n, opportunityId, seenAt, onCorrecting }: { n: ReviewNumber; opportunityId: number; seenAt: string | null; onCorrecting: (on: boolean) => void }) {
  const router = useRouter();
  const [correcting, setOpen] = useState(false);
  const setCorrecting = (on: boolean) => {
    setOpen(on);
    onCorrecting(on);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const id = `figure-${n.key}`;
  const canConfirm = seenAt !== null && n.proposed !== null && (n.state.kind === "check" || n.state.kind === "recheck");
  const again = seenAt !== null && n.state.kind === "recheck" && n.kept !== null && n.kept.value !== n.proposed ? n.kept : null;
  const confirmName = n.state.kind === "recheck" && n.state.now !== null ? n.state.now : n.value; // what Confirm takes

  async function confirm(value: number, note: string) {
    setBusy(true);
    setError(null);
    try {
      const done = await confirmStatementFigure({ opportunity_id: opportunityId, key: n.key, value, note, seen_at: seenAt! });
      if (!done.ok) {
        setError(done.fieldErrors?.value ?? done.error);
        router.refresh(); // FN008: the page loads the new number and its time, so the next press can work (fix round 1, M3)
        return;
      }
      setCorrecting(false);
      router.refresh();
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  function onCorrect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const raw = String(data.get(`${id}-value`) ?? "").trim();
    // dollars as typed ("$84,200", "-1,250.50": an average balance may be below zero), or a whole count
    const cents = toCents(raw.replace(/^-/, "").replace(/[$,\s]/g, ""));
    const value = n.input === "money" ? (cents === null ? null : raw.startsWith("-") ? -cents : cents) : /^\d+$/.test(raw) ? Number(raw) : null;
    if (value === null) return setFieldError(n.input === "money" ? "Enter an amount in dollars, like 84200" : "Enter a whole number, like 2");
    setFieldError(null);
    void confirm(value, String(data.get(`${id}-note`) ?? ""));
  }

  return (
    <div className="flex flex-col gap-1 border-t pt-3 first-of-type:border-t-0 first-of-type:pt-0" aria-labelledby={`${id}-label`} role="group">
      <span id={`${id}-label`} className="text-[0.8125rem] text-muted-foreground">
        {n.label}
      </span>
      <span className="font-heading text-[1.625rem] leading-8 font-semibold tabular-nums">{n.value}</span>
      {n.detail.map((d) => (
        <span key={d} className="meta break-words">
          {d}
        </span>
      ))}
      {n.source && <span className="meta break-words">{n.source}</span>}
      <span className="flex items-center gap-1.5 text-sm font-medium">
        {n.state.kind === "confirmed" ? (
          <>
            <CircleCheck aria-hidden="true" className="size-4 text-success" />
            {n.state.words}
          </>
        ) : n.state.kind === "recheck" ? (
          <>
            <CircleAlert aria-hidden="true" className="size-4 text-warning" />
            {n.state.words}
          </>
        ) : n.state.kind === "check" ? (
          <>
            <CircleAlert aria-hidden="true" className="size-4 text-warning" />
            Needs a check
          </>
        ) : (
          <span className="meta">Nothing to confirm: type it with Correct</span>
        )}
      </span>
      {n.state.kind === "recheck" && (
        <span className="text-sm">{`The statements ${n.state.changed === false ? "still" : "now"} give ${n.state.now ?? "no number"}`}</span>
      )}
      <FormError id={`${id}-error`} message={error} />
      <div className="flex flex-wrap gap-2">
        {canConfirm && (
          <Button type="button" size="sm" disabled={busy} aria-label={`Confirm ${confirmName} for ${n.label}`} className="max-md:h-11" onClick={() => void confirm(n.proposed!, "")}>
            {`Confirm ${confirmName}`}
          </Button>
        )}
        {again && (
          <Button type="button" size="sm" disabled={busy} aria-label={`Keep ${n.value} for ${n.label}`} className="max-md:h-11" onClick={() => void confirm(again.value, again.note ?? "")}>
            {`Keep ${n.value}`}
          </Button>
        )}
        {seenAt !== null && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            aria-label={`Correct ${n.label}`}
            aria-expanded={correcting}
            aria-controls={`${id}-form`}
            className="max-md:h-11"
            onClick={() => setCorrecting(!correcting)}
          >
            Correct
          </Button>
        )}
      </div>
      <form id={`${id}-form`} hidden={!correcting} method="post" noValidate onSubmit={onCorrect} className="mt-1 flex flex-col gap-2">
        <TextField label={n.input === "money" ? "The right amount" : "The right number"} id={`${id}-value`} name={`${id}-value`} inputMode={n.input === "money" ? "decimal" : "numeric"} hint={n.input === "money" ? "In dollars" : undefined} error={fieldError} />
        <TextField label="Why (optional)" id={`${id}-note`} name={`${id}-note`} maxLength={500} />
        <div>
          <Button type="submit" size="sm" disabled={busy} className="max-md:h-11">
            Save the number
          </Button>
        </div>
      </form>
    </div>
  );
}
