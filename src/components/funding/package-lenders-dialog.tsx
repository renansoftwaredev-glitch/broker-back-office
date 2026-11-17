"use client";

import { CircleAlert, CircleCheck } from "lucide-react";
import { type FormEvent, type RefObject, useEffect, useId, useRef, useState } from "react";
import { Modal } from "@/components/calendars/shared";
import { ConsentAsk, type ConsentContext } from "@/components/funding/consent-ask";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import { lendersAwaitingConsent, packageSubmissions, type PressResult } from "@/lib/actions/submissions";
import {
  channelWords, MATCH_WORDS, type MatchRow, PACKAGE_CHANNEL_LABELS, PACKAGE_CHANNELS, PACKAGE_WORDS, type PackageChannel, pressRows, SEND_WORDS,
} from "@/lib/funding/submissions";

const box = "size-4 shrink-0 accent-primary";
const choice = "inline-flex min-h-8 items-center gap-2 text-sm";

// id: the package; why: what refused it (PressResult); consent: the client's application consent for it is what is missing (F2-H), with the
// issuer it was packaged for
export type PressLine = {
  lenderId: number; name: string; channel: PackageChannel; id: number | null; problems: string[]; why: PressResult["why"]; consent: boolean; issuer: string | null;
};

// F2-2b (F-2 spec §9.3): the several-lenders dialog. The deal's product; each ticked lender with its channel (its own first) and, for a
// card, its issuer; one stacking tick when any lender needs it (pressRows); Package. The server checks and packages each lender on its
// own (packageSubmissions), and the dialog turns into the result: how many were packaged, each one's channel with Open the package, each
// refusal in words, and the next step. `rows`: the lenders ticked at the press. `refreshing`: the page is still reading the new packages
// in, so Open the package waits. `onPackaged`: the lenders packaged. `onOpen`: a package's submission, to open in its row. `ask` (F2-H): who
// "Ask Dana to allow these lenders" asks, and how; null: no contact to ask.
export function PackageLendersDialog({ dialog, opportunityId, product, card, rows, unsigned = null, ask = null, refreshing, onPackaged, onOpen, onClose }: {
  dialog: RefObject<HTMLDialogElement | null>;
  opportunityId: number;
  product: string;
  card: boolean;
  rows: MatchRow[];
  unsigned?: string | null; // F2-C2 (F-2 spec §9.3): the 20%+ owners who have not signed, said before Package (information only, no gate)
  ask?: ConsentContext | null;
  refreshing: boolean;
  onPackaged: (lenderIds: number[]) => void;
  onOpen: (submissionId: number) => void;
  onClose: () => void;
}) {
  const id = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  // F2-J (ruling EN941, 2): the lenders the client has not allowed yet, read when the dialog opens (null while reading); the dialog leads
  // with them and their one ask, and packages only the others. A card's consent is per issuer, so the press itself reads it there.
  const [waiting, setWaiting] = useState<number[] | null>(card ? [] : null);
  useEffect(() => {
    if (card) return;
    let live = true;
    lendersAwaitingConsent({ opportunity_id: opportunityId, product, lender_ids: rows.map((r) => r.lenderId) })
      .then((r) => live && setWaiting(r.ok ? r.data.lender_ids : []))
      .catch(() => live && setWaiting([])); // the press reads it again and says so per lender
    return () => {
      live = false;
    };
  }, [card, opportunityId, product, rows]);
  const held = rows.filter((r) => waiting?.includes(r.lenderId));
  const { rows: ordered, stacking } = pressRows(rows.filter((r) => !waiting?.includes(r.lenderId)));
  const [ackError, setAckError] = useState<string | null>(null);
  const [lines, setLines] = useState<PressLine[] | null>(null);
  const ackRef = useRef<HTMLInputElement>(null);
  const close = () => dialog.current?.close();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const ack = data.get(`${id}-ack`) === "on";
    setAckError(null);
    if (stacking.length > 0 && !ack) {
      setAckError(SEND_WORDS.ackNeeded);
      ackRef.current?.focus();
      return;
    }
    const lenders = ordered.map((r) => ({
      lender_id: r.lenderId,
      channel: String(data.get(`${id}-${r.lenderId}-channel`) ?? r.channel) as PackageChannel,
      issuer: card ? String(data.get(`${id}-${r.lenderId}-issuer`) ?? "") : null,
    }));
    const done = await submit(() => packageSubmissions({ opportunity_id: opportunityId, product, card, stacking_ack: ack, lenders }));
    if (!done) return;
    setLines(
      ordered.map((r, i) => {
        const result = done.results.find((x) => x.lender_id === r.lenderId);
        return {
          lenderId: r.lenderId, name: r.name, channel: lenders[i]!.channel, id: result?.id ?? null, problems: result?.problems ?? [], why: result?.why ?? null,
          consent: result?.consent ?? false, issuer: lenders[i]!.issuer || null,
        };
      }),
    );
    onPackaged(done.results.flatMap((x) => (x.id === null ? [] : [x.lender_id])));
  }

  return (
    <Modal dialog={dialog} title={SEND_WORDS.press(rows.length)} sub={SEND_WORDS.product(product)} busy={busy} onClose={onClose}>
      {lines ? (
        <PressResults lines={lines} refreshing={refreshing} onOpen={onOpen} onClose={close} consent={ask && { opportunityId, product, card, ask }} />
      ) : (
        <div className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
          {waiting === null && (
            <p role="status" className="meta">
              {SEND_WORDS.checking}
            </p>
          )}
          {held.length > 0 && (
            <div className="flex flex-col gap-3">
              <p className="text-sm font-medium">{SEND_WORDS.waiting(ask?.first ?? "", held.map((r) => r.name))}</p>
              {ask && <ConsentAsk opportunityId={opportunityId} product={product} card={card} lenders={held.map((r) => ({ id: r.lenderId, name: r.name, issuer: null }))} ask={ask} />}
            </div>
          )}
          {ordered.length === 0 ? (
            <div>
              <Button type="button" variant="outline" onClick={close} className="max-md:h-11 max-md:w-full">
                {SEND_WORDS.close}
              </Button>
            </div>
          ) : (
            <form ref={formRef} method="post" onSubmit={onSubmit} onKeyDown={stopEnterSubmit} noValidate className="flex flex-col gap-4">
              <p className="meta">{SEND_WORDS.lead}</p>
              {unsigned && <p className="text-sm">{unsigned}</p>}
              <ul className="flex flex-col rounded-md border">
                {ordered.map((r, i) => (
                  <li key={r.lenderId} className="border-t px-4 py-3 first:border-t-0">
                    <fieldset className="flex min-w-0 flex-col gap-2">
                      <legend className="text-sm font-medium break-words">{r.name}</legend>
                      <div className="flex flex-wrap gap-x-5">
                        {PACKAGE_CHANNELS.map((channel) => (
                          <label key={channel} className={choice}>
                            <input type="radio" name={`${id}-${r.lenderId}-channel`} value={channel} defaultChecked={channel === r.channel} className={box} />
                            {PACKAGE_CHANNEL_LABELS[channel]}
                          </label>
                        ))}
                      </div>
                      {card && (
                        <TextField label={MATCH_WORDS.issuer} id={`${id}-${r.lenderId}-issuer`} maxLength={120} hint={MATCH_WORDS.issuerHint} error={fieldErrors[`lenders.${i}.issuer`]} />
                      )}
                    </fieldset>
                  </li>
                ))}
              </ul>
              {stacking.length > 0 && (
                <div className="flex flex-col gap-1 text-sm">
                  {stacking.map((line) => (
                    <p key={line}>{`${MATCH_WORDS.stacking}: ${line}`}</p>
                  ))}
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
              <FormError id={`${id}-error`} message={fieldErrors.lenders ?? (Object.keys(fieldErrors).length > 0 ? null : error)} />
              <div className="flex flex-wrap gap-3 max-md:flex-col">
                <Button type="submit" disabled={busy || waiting === null} className="max-md:h-11">
                  {SEND_WORDS.package}
                </Button>
                <Button type="button" variant="outline" disabled={busy} onClick={close} className="max-md:h-11">
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </div>
      )}
    </Modal>
  );
}

// The press's result, the one list the person works from: which lenders were packaged and how each goes (Open the package), which were
// not and why, in words, and the next step. Its heading takes focus when it shows. Fix round 1 (EN890, M2): "also a task" only after the
// check's own problems; a package already open says where it is on its own line, so it adds no step. F2-H (Must fix 2): where the client's
// application consent is what refused lenders, one button asks for all of them at once.
export function PressResults({ lines, refreshing, onOpen, onClose, consent = null }: {
  lines: PressLine[];
  refreshing: boolean;
  onOpen: (submissionId: number) => void;
  onClose: () => void;
  consent?: { opportunityId: number; product: string; card: boolean; ask: ConsentContext } | null;
}) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const made = lines.filter((l) => l.id !== null).length;
  const again = lines.some((l) => l.why === "check" || l.why === "refused");
  const tasks = lines.some((l) => l.why === "check");
  const unasked = lines.filter((l) => l.consent).map((l) => ({ id: l.lenderId, name: l.name, issuer: l.issuer }));
  return (
    <section aria-labelledby={`${id}-made`} className="flex flex-col gap-4 px-5 pb-5 max-md:px-4">
      <h3 ref={heading} id={`${id}-made`} tabIndex={-1} className="font-heading text-lg leading-6 font-semibold">
        {SEND_WORDS.made(made, lines.length)}
      </h3>
      <ul className="flex flex-col rounded-md border text-sm">
        {lines.map((l) => (
          <li key={l.lenderId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t px-4 py-3 first:border-t-0">
            <p className="flex min-w-0 items-start gap-2">
              {l.id === null ? (
                <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
              ) : (
                <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
              )}
              <span className="min-w-0 break-words">
                <span className="font-medium">{l.name}</span>
                {l.id === null ? ` · ${SEND_WORDS.notPackaged}:` : ` · ${channelWords(l.channel)}`}
              </span>
            </p>
            {l.id === null && (
              <ul className="w-full list-disc pl-11 break-words">
                {l.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
            {l.id !== null && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={refreshing}
                onClick={() => onOpen(l.id!)}
                aria-label={`${PACKAGE_WORDS.open}: ${l.name}`}
                className="max-md:h-11 max-md:w-full"
              >
                {PACKAGE_WORDS.open}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {made > 0 && <p className="text-sm">{SEND_WORDS.next}</p>}
      {consent && unasked.length > 0 && <ConsentAsk opportunityId={consent.opportunityId} product={consent.product} card={consent.card} lenders={unasked} ask={consent.ask} />}
      {again && <p className="meta">{tasks ? `${SEND_WORDS.tasks} ${SEND_WORDS.again}` : SEND_WORDS.again}</p>}
      <div>
        <Button type="button" variant="outline" onClick={onClose} className="max-md:h-11 max-md:w-full">
          {SEND_WORDS.close}
        </Button>
      </div>
    </section>
  );
}
