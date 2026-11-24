"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useCloseCollapsible } from "@/components/collapsible";
import { SourceChip } from "@/components/grants/writer/source-chip";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { ConfirmDialog } from "@/components/workflow-list";
import { buildPlan, confirmPlan, type PlanEdit, requestPlanNotes, savePlan } from "@/lib/actions/grant-writing";
import type { SourceView } from "@/lib/grants/writer/sources";

// The Plan page's actions (grant writer Phase 4 Task 7, spec §5.2, §7.3, §9): build the plan from the funder's own instructions and
// criteria, ask for its notes (after the spend question), rename a section, apply one of the funder's limits to it, move it up or down,
// write its notes by hand, place the criteria not yet placed, and confirm the plan, which lands on the Writing page. Each save names only
// what it changes (fix round 1, ruling T7-a), and notes go with the section's updated_at as read, so nothing written since is lost. Each
// one is checked again by its action and its SQL writer.

type Notes = NonNullable<PlanEdit["sections"][number]["planNotes"]>;
// A section as the page read it: what these forms show and what a save is checked against.
export type PlanSection = {
  id: number;
  position: number;
  title: string;
  criterionRefKeys: string[];
  limitRefKey: string | null;
  planNotes: Notes | null;
  updatedAt: string;
};
// One of the funder's limits a section can take (limitOf over the input's submission items), in words: "2,500 words (Project Description)".
export type LimitOption = { refKey: string; words: string };
type Ids = { clientId: number; applicationId: number };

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
// Delta review M1: `blocked`, why it cannot be used now (the research changed): drawn unusable, the reason under it.
export function ConfirmPlanButton({ clientId, applicationId, writing, blocked = null }: Ids & { writing: string; blocked?: string | null }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  async function confirm() {
    if ((await submit(() => confirmPlan(clientId, applicationId), true)) !== null) router.push(writing);
  }
  return (
    <div className="flex max-w-sm flex-col items-end gap-1">
      <Button type="button" focusableWhenDisabled disabled={busy || blocked !== null} className="data-disabled:cursor-not-allowed data-disabled:opacity-50"
        aria-describedby={blocked ? "confirm-plan-hint" : error ? "confirm-plan-error" : undefined} onClick={() => void confirm()}>
        {busy ? "Confirming…" : "Confirm plan"}
      </Button>
      {blocked && <p id="confirm-plan-hint" className="meta">{blocked}</p>}
      <FormError id="confirm-plan-error" message={error} />
    </div>
  );
}

// "Write plan notes" for the sections with no notes that are not already asked for: one write_outline job each, after the spend question.
// The button stays (disabled once nothing is left to ask for), so the focus the dialog gives back is never lost. Delta review M1: `blocked`,
// why it cannot be used now (the research changed), said in its hint.
export function WriteNotesButton({ clientId, applicationId, sectionIds, blocked = null }: Ids & { sectionIds: number[]; blocked?: string | null }) {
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
      <Button type="button" variant="outline" focusableWhenDisabled disabled={sectionIds.length === 0 || blocked !== null} aria-describedby="write-notes-hint"
        className="data-disabled:cursor-not-allowed data-disabled:opacity-50" onClick={() => dialog.current?.showModal()}>
        Write plan notes
      </Button>
      <p id="write-notes-hint" className="meta">
        {blocked ?? (sectionIds.length === 0 ? "Every section has notes or is waiting for them." : `For ${plural(sectionIds.length, "section")} without notes.`)}
      </p>
      <p role="status" className="text-sm empty:sr-only">{said}</p>
      <ConfirmDialog dialogRef={dialog} title={`Write plan notes for ${plural(sectionIds.length, "section")}?`} confirmLabel="Yes, write the notes" busy={busy}
        error={error} onConfirm={() => void confirm()}>
        <p className="text-sm">{ASK}</p>
      </ConfirmDialog>
    </div>
  );
}

// Move up and Move down: the section swaps places with its neighbour. The pressed button keeps the focus as the card moves.
export function MoveButtons({ clientId, applicationId, section, above, below }: Ids & { section: PlanSection; above: PlanSection | null; below: PlanSection | null }) {
  const { busy, error, submit } = useSubmit();
  const pressed = useRef<"up" | "down" | null>(null);
  const up = useRef<HTMLButtonElement>(null);
  const down = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (pressed.current) (pressed.current === "up" ? up : down).current?.focus();
    pressed.current = null;
  }, [section.position]);
  async function move(to: PlanSection, way: "up" | "down") {
    pressed.current = way;
    await submit(() => savePlan(clientId, applicationId, {
      sections: [{ id: section.id, position: to.position }, { id: to.id, position: section.position }],
    }));
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex gap-1.5">
        <Button ref={up} type="button" variant="outline" size="sm" focusableWhenDisabled disabled={busy || !above} aria-label={`Move up: ${section.title}`}
          className="data-disabled:cursor-not-allowed data-disabled:opacity-50" onClick={() => above && void move(above, "up")}>
          Move up
        </Button>
        <Button ref={down} type="button" variant="outline" size="sm" focusableWhenDisabled disabled={busy || !below} aria-label={`Move down: ${section.title}`}
          className="data-disabled:cursor-not-allowed data-disabled:opacity-50" onClick={() => below && void move(below, "down")}>
          Move down
        </Button>
      </div>
      <FormError id={`move-${section.id}-error`} message={error} />
    </div>
  );
}

// A section's title and limit (spec §5.2): the limit is one of the funder's own (`limits`), or none. Only what changed is saved.
export function SectionForm({ clientId, applicationId, section, limits }: Ids & { section: PlanSection; limits: LimitOption[] }) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const close = useCloseCollapsible();
  const id = `section-${section.id}`;
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const title = String(form.get(`${id}-title`) ?? "").trim();
    const limit = String(form.get(`${id}-limit`) ?? "");
    const edit = {
      id: section.id,
      ...(title === section.title ? {} : { title }),
      ...(limit === (section.limitRefKey ?? "") ? {} : { limit: limit === "" ? null : { refKey: limit } }),
    };
    if (Object.keys(edit).length === 1) return close();
    if (await submit(() => savePlan(clientId, applicationId, { sections: [edit] }))) close();
  }
  return (
    <form ref={formRef} onSubmit={(event) => void onSubmit(event)} aria-label={`Edit ${section.title}`} className="flex max-w-xl flex-col gap-3">
      <TextField label="Title" id={`${id}-title`} maxLength={600} required defaultValue={section.title} error={fieldErrors["sections.0.title"]} />
      <SelectField label="Limit" id={`${id}-limit`} defaultValue={section.limitRefKey ?? ""} hint="From the funder's documents.">
        <option value="">No limit</option>
        {limits.map((l) => <option key={l.refKey} value={l.refKey}>{l.words}</option>)}
      </SelectField>
      <FormError id={`${id}-error`} message={error} />
      <div>
        <Button type="submit" variant="outline" focusableWhenDisabled disabled={busy}>{busy ? "Saving…" : "Save the section"}</Button>
      </div>
    </form>
  );
}

// A section's notes by hand: what it must show and the questions for the customer, one a line. The sources, criteria and gaps the notes
// already hold stay as they are. Saved with the section's updated_at as read: refused when the notes changed since (T7-a).
export function NotesForm({ clientId, applicationId, section }: Ids & { section: PlanSection }) {
  const { formRef, busy, error, submit } = useSubmit();
  const close = useCloseCollapsible();
  const notes = section.planNotes ?? NO_NOTES;
  const id = `notes-${section.id}`;
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const purpose = String(form.get(`${id}-purpose`) ?? "").trim();
    const questions = String(form.get(`${id}-questions`) ?? "").split("\n").map((q) => q.trim()).filter(Boolean);
    const planNotes = { ...notes, purpose, questions };
    const saved = await submit(() => savePlan(clientId, applicationId, { sections: [{ id: section.id, planNotes, updatedAt: section.updatedAt }] }));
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
// sections answer it together. One save moves a criterion from one section to another; it names only the sections whose criteria change
// and never a section's notes (T7-a).
// `state`: where each one stands as saved ("Placed in …", "Answered across sections: …", "Not placed yet.").
export function UnplacedForm({ clientId, applicationId, sections, unplaced, refs }: Ids & {
  sections: PlanSection[];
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
    const edits = sections.flatMap((s) => {
      const criterionRefKeys = [...s.criterionRefKeys.filter((k) => !keys.has(k)), ...unplaced.filter((u) => place.get(u.refKey) === s.id).map((u) => u.refKey)];
      return criterionRefKeys.join() === s.criterionRefKeys.join() ? [] : [{ id: s.id, criterionRefKeys }];
    });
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
