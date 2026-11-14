"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { FocusedError } from "@/components/focused-error";
import { TextAreaField, TextField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { Chip, type ChipTone } from "@/components/ui/chip";
import { confirmFact, editFact, rejectFact } from "@/lib/actions/grant-facts";
import type { FactAction, FactState, FactView } from "@/lib/grants/evidence";
import { claimFor, readAnswer } from "@/lib/grants/wizard";
import { FactField } from "./fact-field";

const STATE: Record<FactState, { words: string; tone: ChipTone }> = {
  unconfirmed: { words: "Not confirmed", tone: "warning" },
  confirmed: { words: "Confirmed", tone: "success" },
  expired: { words: "Expired", tone: "danger" },
  rejected: { words: "Rejected", tone: "danger" },
  superseded: { words: "Replaced", tone: "neutral" },
};
const ACTION_WORDS: Record<FactAction, { open: string; submit: string; busy: string }> = {
  confirm: { open: "Confirm", submit: "Confirm fact", busy: "Confirming…" },
  edit: { open: "Edit", submit: "Save edit", busy: "Saving…" },
  reject: { open: "Reject", submit: "Reject fact", busy: "Rejecting…" },
};

// Ruling T10-f (WCAG 2.4.3): a confirm, reject or edit moves the fact to another part of the page (or, for an edit, adds its new version),
// so the row the focus was in goes. The row to focus is named here before the action runs (the refreshed page can come back before the
// action's answer does), and that row takes the focus when it mounts: "fact-<id>" for the same fact in its new place (in the history, its
// closed disclosure opens), "replaces-<id>" for the version that replaced fact <id>. A refusal clears it and the form keeps the focus.
let pendingFocus: string | null = null;

// One fact of the evidence library (spec §9.3, ruling T10-b): the question, its value and claim, where it came from (with the document's
// quote), its state, who confirmed or rejected it, when and with what note, all as text, never markup; then Confirm, Edit and Reject, each
// opening a short form in the row with the note it needs.
export function FactReviewRow({ fact }: { fact: FactView }) {
  const self = useRef<HTMLLIElement>(null);
  const openers = useRef<Partial<Record<FactAction, HTMLButtonElement | null>>>({});
  const back = useRef<FactAction | null>(null);
  const [open, setOpen] = useState<FactAction | null>(null);
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  useEffect(() => {
    if (pendingFocus === null || (pendingFocus !== `fact-${fact.id}` && pendingFocus !== `replaces-${fact.supersedesId}`)) return;
    pendingFocus = null;
    const disclosure = self.current?.closest("details");
    if (disclosure) disclosure.open = true;
    self.current?.focus();
  }, [fact.id, fact.supersedesId]);

  // an opened form's first field takes the focus; Cancel gives it back to the button that opened it
  useEffect(() => {
    if (open) formRef.current?.querySelector<HTMLElement>("input, select, textarea")?.focus();
    else if (back.current) {
      openers.current[back.current]?.focus();
      back.current = null;
    }
  }, [open, formRef]);

  const prefix = `fact-${fact.id}-`;
  const cancel = () => {
    back.current = open;
    setOpen(null);
  };

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!open || busy) return;
    const form = new FormData(event.currentTarget);
    const get = (name: string) => {
      const value = form.get(prefix + name);
      return typeof value === "string" ? value : "";
    };
    const note = get("note");
    pendingFocus = open === "edit" ? `replaces-${fact.id}` : `fact-${fact.id}`;
    const done = await submit(() => {
      if (open === "confirm") return confirmFact({ fact_id: fact.id, note });
      if (open === "reject") return rejectFact({ fact_id: fact.id, note });
      if (fact.key === null) return editFact({ fact_id: fact.id, claim: get("claim"), value: null, note });
      const value = readAnswer(fact.key, get);
      return editFact({ fact_id: fact.id, claim: claimFor(fact.key, value), value, note });
    });
    if (!done) pendingFocus = null;
  }

  return (
    <li ref={self} id={`fact-${fact.id}`} tabIndex={-1} className="flex min-w-0 scroll-mt-24 flex-col gap-1.5 border-b py-4 first:pt-0 last:border-b-0 last:pb-0">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <h3 className="min-w-0 text-sm font-medium text-muted-foreground">{fact.title}</h3>
        <Chip tone={STATE[fact.state].tone}>{STATE[fact.state].words}</Chip>
      </div>
      {fact.value !== null && <p className="font-medium [overflow-wrap:anywhere] whitespace-pre-line">{fact.value}</p>}
      {fact.claim !== null && <p className="text-sm [overflow-wrap:anywhere] whitespace-pre-line">{fact.claim}</p>}
      <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
        {fact.step && `${fact.step} · `}
        {fact.source}
      </p>
      {fact.quote !== null && (
        <blockquote className="border-l-2 pl-3 text-sm text-muted-foreground italic [overflow-wrap:anywhere] whitespace-pre-line">{fact.quote}</blockquote>
      )}
      {fact.confidence !== null && <p className="text-xs text-muted-foreground">{fact.confidence}</p>}
      {fact.checked !== null && (
        <p className="text-sm [overflow-wrap:anywhere]">
          {fact.checked}
          {fact.note && <>: <span className="whitespace-pre-line">{fact.note}</span></>}
        </p>
      )}
      {fact.actions.length > 0 && !open && (
        <div className="flex flex-wrap gap-2 pt-1.5">
          {fact.actions.map((action) => (
            <Button
              key={action}
              ref={(button: HTMLButtonElement | null) => {
                openers.current[action] = button;
              }}
              type="button"
              size="sm"
              variant={action === "confirm" ? "default" : "outline"}
              onClick={() => setOpen(action)}
              aria-label={`${ACTION_WORDS[action].open}: ${fact.title}`}
            >
              {ACTION_WORDS[action].open}
            </Button>
          ))}
        </div>
      )}
      {open && (
        <form ref={formRef} onSubmit={onSubmit} noValidate className="mt-1 flex flex-col gap-3 border-t pt-3">
          {open === "edit" &&
            (fact.key !== null ? (
              <FactField factKey={fact.key} prefix={prefix} values={fact.form ?? {}} error={fieldErrors.value} />
            ) : (
              <TextAreaField label="The fact in one sentence" id={`${prefix}claim`} defaultValue={fact.claim ?? ""} maxLength={1000} error={fieldErrors.claim} />
            ))}
          <TextField
            label={open === "reject" ? `Why it is wrong: ${fact.title}` : `How you checked it: ${fact.title}`}
            id={`${prefix}note`}
            autoComplete="off"
            maxLength={500}
            error={fieldErrors.note}
            hint={
              open === "confirm" ? "Such as: checked against the 2025 tax return. Eligibility checks then use this fact."
              : open === "edit" ? "The new version is saved as confirmed by you. This one is kept in History."
              : fact.state === "confirmed" ? "Needed for a confirmed fact. It is kept in History." : "Optional. It is kept in History."
            }
          />
          <FocusedError id={`${prefix}error`} message={Object.keys(fieldErrors).length > 0 ? null : error} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" variant={open === "reject" ? "destructive" : "default"} focusableWhenDisabled disabled={busy} aria-label={`${busy ? ACTION_WORDS[open].busy : ACTION_WORDS[open].submit}: ${fact.title}`}>
              {busy ? ACTION_WORDS[open].busy : ACTION_WORDS[open].submit}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={cancel}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </li>
  );
}
