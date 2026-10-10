"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { LinkShownOnce } from "@/components/funding/link-panel";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { askClientForStip, deleteStip, saveStip } from "@/lib/actions/offers";
import { OFFER_WORDS as W, STIP_SET_STATUSES, STIP_STATUS_WORDS, stipWords } from "@/lib/funding/offers";
import { renderTemplate } from "@/lib/funding/templates";

export type StipRow = { id: number; title: string; requested_on: string; due_on: string | null; status: string; deletable: boolean };
const dayFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const day = (date: string) => dayFormat.format(Date.parse(`${date}T00:00:00Z`)); // "2026-10-15" is "Oct 15, 2026"
export type MessageNames = { business: string; firstName: string }; // the client's business name and the contact's first name

// A sent submission's stips (conditions; Funding Task 25, spec §5.6): each with when it was asked, when it is due and its status in words.
// "Ask the client" puts a stip still only requested on the client's link (a new link, shown once here, when none is open) and adds the
// message task. Delete is offered only while the database allows it (Task 23 M2: before the client answered).
export function StipsList({ submissionId, stips, names, open }: { submissionId: number; stips: StipRow[]; names: MessageNames; open: boolean }) {
  const [made, setMade] = useState<{ path: string; title: string } | null>(null);
  const [status, setStatus] = useState("");
  const message = (title: string) => (url: string) => renderTemplate("stip_requested", { first_name: names.firstName || "there", business: names.business, stip: title, link: url }).body;
  return (
    <div className="flex flex-col gap-2">
      <h5 className="font-medium">{W.stips}</h5>
      {made && <LinkShownOnce path={made.path} message={message(made.title)} />}
      {stips.length === 0 ? (
        <p className="meta">{W.stipsEmpty}</p>
      ) : (
        <ul aria-label={W.stips} className="flex flex-col gap-2">
          {stips.map((stip) => (
            <StipItem key={stip.id} submissionId={submissionId} stip={stip} open={open} onMade={setMade} onDeleted={setStatus} />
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

function StipItem({ submissionId, stip, open, onMade, onDeleted }: {
  submissionId: number;
  stip: StipRow;
  open: boolean;
  onMade: (made: { path: string; title: string }) => void;
  onDeleted: (status: string) => void;
}) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [status, setStatus] = useState("");

  async function onAsk(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const asked = await submit(() => askClientForStip({ stip_id: stip.id }));
    if (!asked) return;
    if (asked.link) onMade({ path: asked.link, title: stip.title });
    setStatus(asked.unsent ?? W.asked);
    router.refresh();
  }

  async function onDelete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!(await submit(() => deleteStip({ id: stip.id })))) return;
    onDeleted(`Deleted ${stip.title}.`); // this item leaves the page, so the list says it
    router.refresh();
  }

  return (
    <li className="flex flex-col gap-2 border-t pt-2 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap justify-between gap-x-3">
        <span className="min-w-0 font-medium break-words">{stip.title}</span>
        <span>{stipWords(stip.status)}</span>
      </div>
      <p className="meta">{[`${W.requestedOn} ${day(stip.requested_on)}`, ...(stip.due_on ? [`${W.dueOn} ${day(stip.due_on)}`] : [])].join(", ")}</p>
      {open && (
        <div className="flex flex-wrap items-start gap-3">
          {stip.status === "requested" && (
            <form method="post" onSubmit={onAsk}>
              <Button type="submit" variant="outline" size="sm" disabled={busy} aria-label={`${W.askClient}: ${stip.title}`}>
                {W.askClient}
              </Button>
            </form>
          )}
          {stip.deletable && (
            <form method="post" onSubmit={onDelete}>
              <Button type="submit" variant="outline" size="sm" disabled={busy} aria-label={`${W.deleteStip}: ${stip.title}`}>
                {W.deleteStip}
              </Button>
            </form>
          )}
        </div>
      )}
      {open && (
        <Collapsible flat title={`${W.changeStip}: ${stip.title}`}>
          <StipForm submissionId={submissionId} stip={stip} />
        </Collapsible>
      )}
      <FormError id={`stip-${stip.id}-error`} message={error} />
      <p role="status" className="text-sm">
        {status}
      </p>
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
