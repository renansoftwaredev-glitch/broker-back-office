"use client";

import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { FormError, SelectField, TextAreaField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip, type ChipTone } from "@/components/ui/chip";
import { useSubmit } from "@/components/use-submit";
import { decideJudgement, recordJudgement } from "@/lib/actions/grant-judgements";

// One `other` rule's staff judgements on the application page (grant spec §7.1, §8; ruling T23-e), newest first, with who recorded each and
// who decided it. Anyone who reaches the workspace records one with what it rests on; an owner or admin confirms it with what they checked it
// against, or rejects it with why (its author is told). A confirmed judgement is the rule's result at the next check, which a confirm or a
// reject starts. What happened is said in the panel's notice, which takes the focus: the form pressed may leave the page once it refreshes.

export type JudgementItem = {
  id: number;
  outcome: "met" | "not_met";
  state: string;
  note: string;
  recorded: string; // "Recorded by s@example.com, Nov 14, 2026, 3:00 PM"
  decided: string | null; // "Confirmed by o@example.com, Nov 14, 2026, 4:00 PM: Checked the USDA map"
};

const STATE: Readonly<Record<string, { words: string; tone: ChipTone }>> = {
  unconfirmed: { words: "Waiting for an owner or admin", tone: "warning" },
  confirmed: { words: "Confirmed", tone: "success" },
  // fix wave A, F-A6: confirmed, but the customer's facts changed after it, so the check read it as unconfirmed: record it again
  stale: { words: "Out of date: the customer's facts changed after it was confirmed", tone: "warning" },
  rejected: { words: "Rejected", tone: "neutral" },
  expired: { words: "Expired", tone: "neutral" },
};
const OUTCOME = { met: "Met", not_met: "Not met" } as const;

export function JudgementPanel({ applicationId, requirementId, title, items, canRecord, canDecide }: {
  applicationId: number; requirementId: number; title: string; items: JudgementItem[]; canRecord: boolean; canDecide: boolean;
}) {
  const live = items.some((i) => i.state === "unconfirmed" || i.state === "confirmed");
  const notice = useRef<HTMLParagraphElement>(null);
  const [done, setDone] = useState<{ text: string } | null>(null); // a new object each time, so the same words take the focus again
  useEffect(() => {
    if (done) notice.current?.focus();
  }, [done]);
  const onDone = (text: string) => setDone({ text });
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p ref={notice} role="status" tabIndex={-1} className="text-sm font-medium empty:hidden focus:outline-none">
        {done?.text}
      </p>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Not judged yet, so this rule needs verification.</p>
      ) : (
        <ul className="flex flex-col rounded-md border px-4 py-3" aria-label={`Judgements: ${title}`}>
          {items.map((item) => (
            <li key={item.id} className="flex min-w-0 flex-col gap-1.5 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{OUTCOME[item.outcome]}</span>
                <Chip tone={STATE[item.state]?.tone ?? "neutral"}>{STATE[item.state]?.words ?? "Not confirmed"}</Chip>
              </div>
              <p className="text-sm [overflow-wrap:anywhere]">{item.note}</p>
              <p className="meta [overflow-wrap:anywhere]">{item.recorded}</p>
              {item.decided && <p className="meta [overflow-wrap:anywhere]">{item.decided}</p>}
              {canDecide && item.state === "unconfirmed" && <DecideForm item={item} title={title} onDone={onDone} />}
            </li>
          ))}
        </ul>
      )}
      {canRecord &&
        (live ? (
          <details>
            <summary className="w-fit cursor-pointer text-sm font-medium underline-offset-2 hover:underline">Record a new judgement</summary>
            <div className="pt-3">
              <RecordForm applicationId={applicationId} requirementId={requirementId} onDone={onDone} />
            </div>
          </details>
        ) : (
          <RecordForm applicationId={applicationId} requirementId={requirementId} onDone={onDone} />
        ))}
    </div>
  );
}

function RecordForm({ applicationId, requirementId, onDone }: { applicationId: number; requirementId: number; onDone: (text: string) => void }) {
  const uid = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const done = await submit(() =>
      recordJudgement({
        application_id: applicationId,
        requirement_id: requirementId,
        outcome: String(form.get(`${uid}outcome`) ?? "") as "met", // checked by the action
        note: String(form.get(`${uid}note`) ?? ""),
      }),
    );
    if (done === null) return;
    formRef.current?.reset();
    onDone("Recorded. An owner or admin confirms it, and then the check runs again.");
  }

  return (
    <form ref={formRef} method="post" onSubmit={(event) => void onSubmit(event)} noValidate className="flex max-w-xl flex-col gap-3">
      <SelectField label="Does the customer meet it? (required)" id={`${uid}outcome`} defaultValue="" error={fieldErrors.outcome}>
        <option value="" disabled>
          Choose
        </option>
        <option value="met">Yes, it is met</option>
        <option value="not_met">No, it is not met</option>
      </SelectField>
      <TextAreaField
        label="What it rests on (required)"
        id={`${uid}note`}
        maxLength={1000}
        error={fieldErrors.note}
        hint="Cite the fact or document, for example: the project address is in Lake County, which the USDA map lists as rural."
      />
      <FormError id={`${uid}error`} message={Object.keys(fieldErrors).length > 0 ? null : error} />
      <div>
        <Button type="submit" variant="outline" focusableWhenDisabled disabled={busy}>
          {busy ? "Recording…" : "Record judgement"}
        </Button>
      </div>
    </form>
  );
}

function DecideForm({ item, title, onDone }: { item: JudgementItem; title: string; onDone: (text: string) => void }) {
  const uid = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function decide(approve: boolean) {
    if (busy || !formRef.current) return;
    const note = String(new FormData(formRef.current).get(`${uid}note`) ?? "");
    if ((await submit(() => decideJudgement({ fact_id: item.id, approve, note }))) === null) return;
    onDone(approve ? "Confirmed. The check runs again shortly." : "Rejected. The person who recorded it is told. The check runs again shortly.");
  }

  return (
    <form ref={formRef} method="post" onSubmit={(event) => event.preventDefault()} noValidate aria-label={`Decide the judgement: ${title}`} className="flex flex-col gap-3 border-t pt-3">
      <TextAreaField
        label="Your note (required)"
        id={`${uid}note`}
        maxLength={500}
        error={fieldErrors.note}
        hint="To confirm, say what you checked it against. To reject, say why it is wrong."
      />
      <FormError id={`${uid}error`} message={Object.keys(fieldErrors).length > 0 ? null : error} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" focusableWhenDisabled disabled={busy} onClick={() => void decide(true)}>
          Confirm judgement
        </Button>
        <Button type="button" size="sm" variant="outline" focusableWhenDisabled disabled={busy} onClick={() => void decide(false)}>
          Reject judgement
        </Button>
      </div>
    </form>
  );
}
