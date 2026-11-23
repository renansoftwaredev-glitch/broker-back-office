"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { deleteStip, saveStip } from "@/lib/actions/offers";
import { staffTitle } from "@/lib/funding/items";
import { OFFER_WORDS as W, STIP_SET_STATUSES, STIP_STATUS_WORDS, stipWords } from "@/lib/funding/offers";
import { dayWords } from "@/lib/format";

export type StipRow = { id: number; title: string; requested_on: string; due_on: string | null; status: string; deletable: boolean };
export type MessageNames = { business: string; firstName: string }; // the client's business name and the contact's first name

// A sent submission's stips (conditions; Funding Task 25, spec §5.6): each with when it was asked, when it is due and its status in words.
// Delete is offered only while the database allows it (Task 23 M2: before the client answered). Task F1-10 fix round 1 (EN745, I1, C464):
// no condition is asked from here: the deal page's Missing band asks every condition not asked yet in one press (one link, one email
// chain that counts them), so a condition never starts a chain of its own; the list says so while one waits to be asked.
// Fix round 2 (EN747, N4): `press`, the conditions Missing's press would ask: the line shows only when it holds one of these.
export function StipsList({ submissionId, stips, names, open, press = [] }: { submissionId: number; stips: StipRow[]; names: MessageNames; open: boolean; press?: readonly number[] }) {
  const [status, setStatus] = useState("");
  return (
    <div className="flex flex-col gap-2">
      <h5 className="font-medium">{W.stips}</h5>
      {open && stips.some((s) => press.includes(s.id)) && (
        <p className="meta">{`Ask ${names.firstName || "the client"} for these from Missing, at the top of the page: one press asks for every condition not asked yet.`}</p>
      )}
      {stips.length === 0 ? (
        <p className="meta">{W.stipsEmpty}</p>
      ) : (
        <ul aria-label={W.stips} className="flex flex-col gap-2">
          {stips.map((stip) => (
            <StipItem key={stip.id} submissionId={submissionId} stip={stip} open={open} onDeleted={setStatus} />
          ))}
        </ul>
      )}
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      {open && (
        <Collapsible flat title={W.addStip}>
          <StipForm submissionId={submissionId} stip={null} />
        </Collapsible>
      )}
    </div>
  );
}

function StipItem({ submissionId, stip, open, onDeleted }: { submissionId: number; stip: StipRow; open: boolean; onDeleted: (status: string) => void }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const title = staffTitle(stip.title); // F2-K (C586): a condition in staff words; its form edits the title as stored

  async function onDelete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!(await submit(() => deleteStip({ id: stip.id })))) return;
    onDeleted(`Deleted ${title}.`); // this item leaves the page, so the list says it
    router.refresh();
  }

  return (
    <li className="flex flex-col gap-2 border-t pt-2 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap justify-between gap-x-3">
        <span className="min-w-0 font-medium break-words">{title}</span>
        <span>{stipWords(stip.status)}</span>
      </div>
      <p className="meta">{[`${W.requestedOn} ${dayWords(stip.requested_on)}`, ...(stip.due_on ? [`${W.dueOn} ${dayWords(stip.due_on)}`] : [])].join(", ")}</p>
      {open && stip.deletable && (
        <form method="post" onSubmit={onDelete}>
          <Button type="submit" variant="outline" size="sm" disabled={busy} aria-label={`${W.deleteStip}: ${title}`}>
            {W.deleteStip}
          </Button>
        </form>
      )}
      {open && (
        <Collapsible flat title={`${W.changeStip}: ${title}`}>
          <StipForm submissionId={submissionId} stip={stip} />
        </Collapsible>
      )}
      <FormError id={`stip-${stip.id}-error`} message={error} />
    </li>
  );
}

function StipForm({ submissionId, stip }: { submissionId: number; stip: StipRow | null }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const close = useCloseCollapsible();
  const [status, setStatus] = useState("");
  const p = stip ? `stip-${stip.id}-` : `stip-new-${submissionId}-`;
  // "asked of the client" is set by asking, never by hand: such a stip keeps its status unless staff pick another
  const settable: readonly string[] = STIP_SET_STATUSES;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(`${p}${name}`) ?? "");
    const chosen = text("status");
    const saved = await submit(() =>
      saveStip({
        submission_id: submissionId,
        ...(stip ? { id: stip.id } : {}),
        title: text("title"),
        due_on: text("due_on"),
        ...(stip && chosen !== stip.status && settable.includes(chosen) ? { status: chosen as (typeof STIP_SET_STATUSES)[number] } : {}),
      }),
    );
    if (!saved) return;
    if (!stip) form.reset();
    setStatus(W.saved);
    close();
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <TextField label={W.stipTitle} id={`${p}title`} defaultValue={stip?.title ?? ""} maxLength={200} error={fieldErrors.title ?? null} hint="The client reads this when you ask them for it." />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label={W.stipDue} type="date" id={`${p}due_on`} defaultValue={stip?.due_on ?? ""} error={fieldErrors.due_on ?? null} />
        {stip && (
          <SelectField label={W.stipStatus} id={`${p}status`} defaultValue={stip.status} error={fieldErrors.status ?? null}>
            {stip.status === "asked_of_client" && <option value="asked_of_client">{STIP_STATUS_WORDS.asked_of_client}</option>}
            {STIP_SET_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STIP_STATUS_WORDS[s]}
              </option>
            ))}
          </SelectField>
        )}
      </div>
      <FormError id={`${p}error`} message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          {W.saveStip}
        </Button>
      </div>
    </form>
  );
}
