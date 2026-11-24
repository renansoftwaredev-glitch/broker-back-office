"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { Modal, openModal } from "@/components/calendars/shared";
import { FocusedError } from "@/components/focused-error";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { recordWatch } from "@/lib/actions/watches";
import { dayWords } from "@/lib/format";
import { askLine, fundedMax, nothingHint, recordable, takesFee, WATCH_WORDS, type WatchRow, watchLine } from "@/lib/funding/watch";

const box = "mt-0.5 size-4 shrink-0 accent-primary";

// "What did you find?" (funding F-2 spec §8.4, F2-E): what to ask, then "They funded with one of these lenders" (which lender, funded on,
// amount funded) or "Nothing found", and Save. Recording a fee is the money grant's (G8): without it that choice is off and says why; with
// no lender left on the watch it is not there at all (EN923, N3). `onSaved`: the result in words. EN921: the hint follows the midway check (M3); the funded day is at most
// today and the watch's last day (M4); a watch ended with nothing found takes only the fee (M5).
export function WatchForm({ watch, today, money, onSaved }: { watch: WatchRow; today: string; money: boolean; onSaved: (words: string) => void }) {
  const p = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [found, setFound] = useState<"funded" | "nothing" | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const firstRef = useRef<HTMLInputElement>(null);
  const named = takesFee(watch); // EN923 (N3): a lender is left to name
  const canFee = money && named;
  const ended = watch.outcome === "none";
  const ends = dayWords(watch.ends_on);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (found === null) {
      setPickError(WATCH_WORDS.pick);
      firstRef.current?.focus();
      return;
    }
    setPickError(null);
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(`${p}${name}`) ?? "");
    const lenderId = Number(field("lender"));
    const done = await submit(() =>
      recordWatch(found === "nothing" ? { found, watch_id: watch.watch_id } : { found, watch_id: watch.watch_id, lender_id: lenderId, funded_on: field("on"), amount: field("amount") }),
    );
    if (!done) return;
    formRef.current?.reset();
    setFound(null);
    onSaved(
      done.result === "fee"
        ? WATCH_WORDS.savedFee(watch.business, watch.lenders.find((l) => l.id === lenderId)?.name ?? "the lender")
        : done.result === "ended"
          ? WATCH_WORDS.savedEnded
          : done.result === "already"
            ? WATCH_WORDS.savedAlready
            : WATCH_WORDS.savedMidway(ends),
    );
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <p className="max-w-[62ch] text-sm">{ended ? WATCH_WORDS.afterEnd(ends) : askLine(watch, today)}</p>
      <fieldset className="flex min-w-0 flex-col gap-3" aria-describedby={pickError ? `${p}pick` : undefined}>
        <legend className="sr-only">{WATCH_WORDS.dialog}</legend>
        {named && (
          <div className="flex flex-col gap-1">
            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                ref={canFee ? firstRef : undefined}
                type="radio"
                name={`${p}found`}
                value="funded"
                disabled={!canFee}
                checked={found === "funded"}
                onChange={() => setFound("funded")}
                aria-describedby={canFee ? undefined : `${p}nofee`}
                className={box}
              />
              {WATCH_WORDS.funded}
            </label>
            {!canFee && (
              <p id={`${p}nofee`} className="ml-6 text-sm text-muted-foreground">
                {WATCH_WORDS.noMoney}
              </p>
            )}
          </div>
        )}
        {found === "funded" && (
          <div className="ml-6 grid gap-3 sm:grid-cols-2">
            <SelectField label={WATCH_WORDS.lender} id={`${p}lender`} defaultValue={String(watch.lenders[0]?.id ?? "")} error={fieldErrors.lender_id ?? null}>
              {watch.lenders.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </SelectField>
            <TextField label={WATCH_WORDS.fundedOn} id={`${p}on`} type="date" defaultValue={fundedMax(watch, today)} max={fundedMax(watch, today)} hint={WATCH_WORDS.fundedOnHint} error={fieldErrors.funded_on ?? null} />
            <div className="sm:col-span-2">
              <TextField label={WATCH_WORDS.amount} id={`${p}amount`} inputMode="decimal" autoComplete="off" hint={WATCH_WORDS.amountHint} error={fieldErrors.amount ?? null} />
            </div>
          </div>
        )}
        {!ended && (
          <div className="flex flex-col gap-1">
            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                ref={canFee ? undefined : firstRef}
                type="radio"
                name={`${p}found`}
                value="nothing"
                checked={found === "nothing"}
                onChange={() => setFound("nothing")}
                aria-describedby={`${p}nothing`}
                className={box}
              />
              {WATCH_WORDS.nothing}
            </label>
            <p id={`${p}nothing`} className="ml-6 text-sm text-muted-foreground">
              {nothingHint(watch)}
            </p>
          </div>
        )}
        <FormError id={`${p}pick`} message={pickError} />
      </fieldset>
      <FocusedError id={`${p}error`} message={Object.keys(fieldErrors).length > 0 ? null : error} />
      <div>
        <Button type="submit" disabled={busy} className="max-md:h-11 max-md:w-full">
          {WATCH_WORDS.save}
        </Button>
      </div>
    </form>
  );
}

// The deal's header panel (#panel-watch, the lost headline's Record what you found): the form while the watch is open, its line once it
// ended (EN921, M5: with the form still, for a money holder, when it ended with nothing found). The result line stays here after the page
// refreshes onto the new state.
export function WatchPanel({ watch, today, money }: { watch: WatchRow; today: string; money: boolean }) {
  const router = useRouter();
  const [done, setDone] = useState("");
  const doneRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);
  return (
    <div className="flex flex-col gap-3">
      {watch.outcome !== null && <p className="text-sm">{watchLine(watch)}</p>}
      {recordable(watch, money) && (
        <WatchForm
          watch={watch}
          today={today}
          money={money}
          onSaved={(words) => {
            setDone(words);
            router.refresh();
          }}
        />
      )}
      <p ref={doneRef} role="status" tabIndex={-1} className="min-h-5 text-sm">
        {done}
      </p>
    </div>
  );
}

// Funding HQ's row button: the same form in a dialog; once saved, the dialog says so with Done, and closing it refreshes the list.
export function WatchButton({ watch, today, money }: { watch: WatchRow; today: string; money: boolean }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [done, setDone] = useState<string | null>(null);
  const doneRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);
  return (
    <>
      <Button type="button" variant="outline" size="sm" className="w-fit max-sm:h-11 max-sm:w-full" onClick={() => openModal(dialog)}>
        {WATCH_WORDS.record}
        <span className="sr-only"> for {watch.business}</span>
      </Button>
      <Modal
        dialog={dialog}
        title={WATCH_WORDS.dialog}
        sub={watch.business}
        onClose={() => {
          if (done === null) return;
          setDone(null);
          router.refresh();
        }}
      >
        <div className="px-5 pb-5 max-md:px-4">
          {done === null ? (
            <WatchForm watch={watch} today={today} money={money} onSaved={setDone} />
          ) : (
            <div className="flex flex-col gap-4">
              <p ref={doneRef} role="status" tabIndex={-1} className="text-sm">
                {done}
              </p>
              <div>
                <Button type="button" onClick={() => dialog.current?.close()} className="max-md:h-11 max-md:w-full">
                  {WATCH_WORDS.done}
                </Button>
              </div>
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
