"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { useCloseCollapsible } from "@/components/collapsible";
import { SourceChip } from "@/components/grants/writer/source-chip";
import { FormError, SelectField, TextAreaField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { ConfirmDialog } from "@/components/workflow-list";
import { buildPlan, confirmPlan, type PlanEdit, requestPlanNotes, savePlan } from "@/lib/actions/grant-writing";
import type { SourceView } from "@/lib/grants/writer/sources";

// The Plan page's actions (grant writer Phase 4 Task 7, spec §7.3, §9): build the plan from the funder's own instructions and criteria,
// ask for its notes (after the spend question), write a section's notes by hand, place the criteria not yet placed, and confirm the plan,
// which lands on the Writing page. Each one is checked again by its action and its SQL writer.

export type SectionEdit = PlanEdit["sections"][number];
type Ids = { clientId: number; applicationId: number };
type Notes = NonNullable<SectionEdit["planNotes"]>;

const ASK = "This will use part of this month's AI allowance. Continue?"; // spec §7.3, the same words for every role (no estimate helper yet)
const NO_NOTES: Notes = { purpose: "", answers: [], evidence: [], carry: [], gaps: [], questions: [] };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// The primary action while the plan has no section: buildPlan writes it, and the refreshed page shows it.
export function BuildPlanButton({ clientId, applicationId }: Ids) {
  const { busy, error, submit } = useSubmit();
  return (
    <div className="flex flex-col items-end gap-1">
      <Button type="button" focusableWhenDisabled disabled={busy} onClick={() => void submit(() => buildPlan(clientId, applicationId))}>
        {busy ? "Building…" : "Build the plan"}
      </Button>
      <FormError id="build-plan-error" message={error} />
    </div>
  );
}

// The primary action: confirms the plan and goes back to the Writing page, which then reads it as confirmed (the Flow of Task 7).
export function ConfirmPlanButton({ clientId, applicationId, writing }: Ids & { writing: string }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  async function confirm() {
    if ((await submit(() => confirmPlan(clientId, applicationId), true)) !== null) router.push(writing);
  }
  return (
    <div className="flex max-w-sm flex-col items-end gap-1">
      <Button type="button" focusableWhenDisabled disabled={busy} aria-describedby={error ? "confirm-plan-error" : undefined} onClick={() => void confirm()}>
        {busy ? "Confirming…" : "Confirm plan"}
      </Button>
      <FormError id="confirm-plan-error" message={error} />
    </div>
  );
}

// "Write plan notes" for the sections with no notes that are not already asked for: one write_outline job each, after the spend question.
// The button stays (disabled once nothing is left to ask for), so the focus the dialog gives back is never lost.
export function WriteNotesButton({ clientId, applicationId, sectionIds }: Ids & { sectionIds: number[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { busy, error, submit } = useSubmit();
  const [said, setSaid] = useState("");
  async function confirm() {
    const data = await submit(() => requestPlanNotes(clientId, applicationId, sectionIds));
    if (!data) return;
    dialog.current?.close();
    setSaid(`Asked for notes on ${plural(data.asked, "section")}. You are told when they are ready.`);
  }
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5">
      {/* focusable when disabled, so it carries aria-disabled and data-disabled rather than :disabled, which the house look keys on */}
      <Button type="button" variant="outline" focusableWhenDisabled disabled={sectionIds.length === 0} aria-describedby="write-notes-hint"
        className="data-disabled:cursor-not-allowed data-disabled:opacity-50" onClick={() => dialog.current?.showModal()}>
        Write plan notes
      </Button>
      <p id="write-notes-hint" className="meta">
        {sectionIds.length === 0 ? "Every section has notes or is waiting for them." : `For ${plural(sectionIds.length, "section")} without notes.`}
      </p>
      <p role="status" className="text-sm empty:sr-only">{said}</p>
      <ConfirmDialog dialogRef={dialog} title={`Write plan notes for ${plural(sectionIds.length, "section")}?`} confirmLabel="Yes, write the notes" busy={busy}
        error={error} onConfirm={() => void confirm()}>
        <p className="text-sm">{ASK}</p>
      </ConfirmDialog>
    </div>
  );
}

// A section's notes by hand: what it must show and the questions for the customer, one a line. The sources, criteria and gaps the notes
// already hold stay as they are.
export function NotesForm({ clientId, applicationId, section }: Ids & { section: SectionEdit }) {
  const { formRef, busy, error, submit } = useSubmit();
  const close = useCloseCollapsible();
  const notes = section.planNotes ?? NO_NOTES;
  const id = `notes-${section.id}`;
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const purpose = String(form.get(`${id}-purpose`) ?? "").trim();
    const questions = String(form.get(`${id}-questions`) ?? "").split("\n").map((q) => q.trim()).filter(Boolean);
    const saved = await submit(() => savePlan(clientId, applicationId, { sections: [{ ...section, planNotes: { ...notes, purpose, questions } }] }));
    if (saved) close();
  }
  return (
    <form ref={formRef} onSubmit={(event) => void onSubmit(event)} aria-label={`Notes for ${section.title}`} className="flex max-w-xl flex-col gap-3">
      <TextAreaField label="What this section must show" id={`${id}-purpose`} maxLength={600} defaultValue={notes.purpose} hint="One or two sentences." />
      <TextAreaField label="Questions for the customer" id={`${id}-questions`} defaultValue={notes.questions.join("\n")} hint="One question a line. No ID or card numbers." />
      <FormError id={`${id}-error`} message={error} />
      <div>
        <Button type="submit" variant="outline" focusableWhenDisabled disabled={busy}>{busy ? "Saving…" : "Save notes"}</Button>
      </div>
    </form>
  );
}

// The criteria the funder publishes that no section answers yet (spec §9.1 rule 2): each is added to a section, or staff say how the
// sections answer it together. Saved with every section, so moving a criterion from one section to another takes one save.
// `state`: where each one stands as saved ("Placed in …", "Answered across sections: …", "Not placed yet.").
export function UnplacedForm({ clientId, applicationId, sections, unplaced, refs }: Ids & {
  sections: SectionEdit[];
  unplaced: { refKey: string; name: string; note: string | null; state: string }[];
  refs: Readonly<Record<string, SourceView>>;
}) {
  const { formRef, busy, error, submit } = useSubmit();
  const [said, setSaid] = useState("");
  const keys = new Set(unplaced.map((u) => u.refKey));
  const placedIn = (refKey: string) => sections.find((s) => s.criterionRefKeys.includes(refKey))?.id ?? "";
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaid("");
    const form = new FormData(event.currentTarget);
    const place = new Map(unplaced.map((u, i) => [u.refKey, Number(form.get(`unplaced-${i}-section`) || 0)]));
    const edits = sections.map((s) => ({
      ...s,
      criterionRefKeys: [...s.criterionRefKeys.filter((k) => !keys.has(k)), ...unplaced.filter((u) => place.get(u.refKey) === s.id).map((u) => u.refKey)],
    }));
    const notes = unplaced.map((u, i) => ({ refKey: u.refKey, note: String(form.get(`unplaced-${i}-note`) ?? "").trim() || null }));
    if (await submit(() => savePlan(clientId, applicationId, { sections: edits, unplaced: notes }))) setSaid("Saved.");
  }
  return (
    <form ref={formRef} onSubmit={(event) => void onSubmit(event)} aria-label="Place the criteria not yet placed" className="flex flex-col gap-4">
      {unplaced.map((u, i) => (
        <fieldset key={u.refKey} className="flex min-w-0 flex-col gap-3 border-t pt-4 first:border-t-0 first:pt-0">
          <legend className="font-medium [overflow-wrap:anywhere]">{u.name}</legend>
          <SourceChip refKey={u.refKey} refs={refs} />
          <p className="text-sm [overflow-wrap:anywhere]">{u.state}</p>
          <SelectField label="Add it to a section" id={`unplaced-${i}-section`} defaultValue={String(placedIn(u.refKey))}>
            <option value="">No single section</option>
            {sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </SelectField>
          <TextAreaField label="Or say how the sections answer it" id={`unplaced-${i}-note`} maxLength={1000} defaultValue={u.note ?? ""}
            hint="10 characters or more. No ID or card numbers." />
        </fieldset>
      ))}
      <FormError id="unplaced-error" message={error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" focusableWhenDisabled disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
        <p role="status" className="text-sm empty:sr-only">{said}</p>
      </div>
    </form>
  );
}
