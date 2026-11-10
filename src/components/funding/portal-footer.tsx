"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { HeldBoxes } from "./apply/held-boxes";
import { type HeldGroup, type OnRecordChoices, preferencesToSave } from "./apply/held";
import { post } from "./link-post";

// The client's funding file, its footer and its dead-link request (Task F1-5a, funding spec §13.1, §13.2 item 5, §13.6): the broker footer
// line, Email and text preferences (saved by link_preferences_set as built) and Close my file, asked first in a modal dialog. Every word is
// LINK_COPY's. Task F1-4 (C419, EN673 (4)): while boxes from step 1 are held, the preferences show them ticked in place of their questions,
// and a save says no for each one unticked, so a save never hides them.

// Phone action buttons are 44 px tall and full width; 36 px from the small breakpoint up.
const ACTION = "max-sm:h-11 max-sm:w-full";

// The texts question is a text opt-in, so it carries the rates and STOP words (fix round 1, EN682 I1).
const QUESTIONS: readonly { name: "email-marketing" | "texts"; legend: string; hint: string | null }[] = [
  { name: "email-marketing", legend: LINK_COPY.prefEmail, hint: null },
  { name: "texts", legend: LINK_COPY.prefTexts, hint: LINK_COPY.prefTextsHint },
];

// What is on record for the two choices the form saves (Task F1-5b, C430): the newest consent row of each, null when there is none.
export type { OnRecordChoices } from "./apply/held";
const RECORD_KEY = { "email-marketing": "emailMarketing", texts: "texts" } as const;
// What a save sent, and which held boxes were ticked in it
type SavedHandler = (sent: { emailMarketing: boolean | null; texts: boolean | null }, ticked: ReadonlySet<HeldGroup["key"]>) => void;

// Each choice is its own question, yes or no. What is on record is the starting answer (F1-5b, C430); with nothing on record nothing is
// chosen for the client, so a save never states a choice the client did not make. A question whose box is held from step 1 is that box
// instead, ticked (F1-4, C419). `onSaved` hears what a save sent and which held boxes were ticked (EN707 I1: the page keeps what is on
// record from it); each question starts from `onRecord` again whenever that changes.
function Preferences({ open, onRecord, held, onSaved }: { open: boolean; onRecord: OnRecordChoices; held: readonly HeldGroup[]; onSaved?: SavedHandler }) {
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const [result, setResult] = useState<{ text: string; error: boolean } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const asked = QUESTIONS.filter((q) => !held.some((g) => g.key === (q.name === "texts" ? "texts" : "marketing")));

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const unanswered = asked.filter((q) => form.get(q.name) === null).map((q) => q.name);
    setMissing(new Set(unanswered));
    if (unanswered.length > 0) {
      setResult({ text: LINK_COPY.preferencesChoose, error: true });
      formRef.current?.querySelector<HTMLInputElement>(`input[name="${unanswered[0]}"]`)?.focus();
      return;
    }
    setBusy(true);
    setResult(null);
    const ticked = new Set(held.filter((g) => form.has(`held-${g.key}`)).map((g) => g.key));
    const choices = preferencesToSave(held, ticked, { emailMarketing: form.get("email-marketing") === "yes", texts: form.get("texts") === "yes" });
    // a reply that is not one of ours (a page in between) is a failure in the page's own words, and frees the button (fix round 1, M3)
    const answer = await post("/preferences", choices, LINK_COPY.preferencesFailed).catch(() => ({ ok: false as const, message: LINK_COPY.preferencesFailed }));
    setBusy(false);
    setResult(answer.ok ? { text: LINK_COPY.preferencesSaved, error: false } : { text: answer.message, error: true });
    if (answer.ok) onSaved?.(choices, ticked);
  }

  return (
    <div id="link-preferences" hidden={!open} className="card flex basis-full flex-col gap-4 p-4 sm:p-5">
      <h2 className="section-title">{LINK_COPY.preferences}</h2>
      <form ref={formRef} id="link-preferences-form" method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {/* EN707 M3: the panel says what its save does: yes or no only over the questions it asks, and a save writes the held boxes */}
        {asked.length > 0 && <p className="text-sm">{LINK_COPY.preferencesLead}</p>}
        <HeldBoxes idPrefix="pref" held={held} hint={LINK_COPY.heldHintSave} />
        {asked.map((q) => (
          <fieldset
            key={`${q.name}-${onRecord[RECORD_KEY[q.name]] ?? "none"}`}
            role="radiogroup"
            aria-invalid={missing.has(q.name) ? true : undefined}
            aria-describedby={[q.hint && `link-pref-${q.name}-hint`, missing.has(q.name) && `link-pref-${q.name}-missing`, "link-preferences-status"].filter(Boolean).join(" ")}
            className="flex flex-col gap-1"
          >
            <legend className="text-sm font-medium">{q.legend}</legend>
            {q.hint && (
              <p id={`link-pref-${q.name}-hint`} className="meta">
                {q.hint}
              </p>
            )}
            {/* the question left unanswered says so on screen, not only by focus (fix round 1, M5) */}
            {missing.has(q.name) && (
              <p id={`link-pref-${q.name}-missing`} className="text-sm font-medium text-destructive">
                {LINK_COPY.prefMissing}
              </p>
            )}
            <div className="flex flex-wrap gap-x-6">
              {(["yes", "no"] as const).map((value) => (
                <label key={value} className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8">
                  <input
                    type="radio"
                    name={q.name}
                    value={value}
                    defaultChecked={onRecord[RECORD_KEY[q.name]] === (value === "yes" ? "granted" : "revoked")}
                    className="size-5 shrink-0"
                    onChange={() => setMissing((was) => new Set([...was].filter((n) => n !== q.name)))}
                  />
                  {value === "yes" ? LINK_COPY.yes : LINK_COPY.no}
                </label>
              ))}
            </div>
          </fieldset>
        ))}
        <div>
          <Button type="submit" disabled={busy} className={ACTION}>
            {LINK_COPY.preferencesSave}
          </Button>
        </div>
        <p id="link-preferences-status" role="status" className={result?.error ? "text-sm text-destructive" : "text-sm font-medium"}>
          {result?.text}
        </p>
      </form>
    </div>
  );
}

// Close my file (§13.6): the dialog asks first and starts on the button that keeps the file open (the first one in it: a modal dialog
// focuses its first control); Escape and Keep my file open close it and give focus back to Close my file. On yes the file closes and the page says so (the caller moves focus there).
function CloseFile({ onClosed }: { onClosed: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function openDialog() {
    setError(null);
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }

  async function onConfirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const answer = await post("/close", { confirm: true }, LINK_COPY.closeFailed).catch(() => ({ ok: false as const, message: LINK_COPY.closeFailed }));
    setBusy(false);
    if (!answer.ok) return setError(answer.message);
    dialog.current?.close();
    onClosed();
  }

  return (
    <>
      <Button type="button" variant="outline" onClick={openDialog} className={ACTION}>
        {LINK_COPY.closeFile}
      </Button>
      <dialog
        ref={dialog}
        // not dismissed while the close is posting, so its answer always lands in the open dialog (fix round 1, M4)
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
        aria-labelledby="link-close-title"
        aria-describedby="link-close-body"
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border bg-popover p-5 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
      >
        <form method="post" onSubmit={onConfirm} noValidate className="flex flex-col gap-4">
          <h2 id="link-close-title" className="font-heading text-xl leading-7 font-semibold">
            {LINK_COPY.closeTitle}
          </h2>
          <p id="link-close-body" className="text-sm">
            {LINK_COPY.closeBody}
          </p>
          <p role="status" className="text-sm text-destructive">
            {error}
          </p>
          <div className="flex flex-wrap gap-3 max-sm:flex-col">
            <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()} className={ACTION}>
              {LINK_COPY.closeKeep}
            </Button>
            <Button type="submit" variant="destructive" disabled={busy} className={ACTION}>
              {LINK_COPY.closeConfirm}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}

/**
 * The footer: the broker footer line when the profile has an address, and the privacy policy link when it has one; while the file is open,
 * Email and text preferences (`preferences` false: not a funding link, so no funding question, C431) and Close my file (`canClose`: an
 * open funding deal, C431).
 */
export function PortalFooter({
  line,
  privacyUrl = null,
  preferences,
  held = [],
  onSaved,
  canClose,
  closed,
  onClosed,
}: {
  line: string | null;
  privacyUrl?: string | null;
  preferences: OnRecordChoices | false;
  held?: readonly HeldGroup[];
  onSaved?: SavedHandler;
  canClose: boolean;
  closed: boolean;
  onClosed: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <footer className="flex flex-col gap-4 border-t border-border pt-6">
      {/* the panel opens right under its toggle, before Close my file (fix round 1, M8): a full-width row of its own when open */}
      {!closed && (preferences || canClose) && (
        <div className="flex flex-wrap gap-3 max-sm:flex-col">
          {preferences && (
            <>
              <Button type="button" variant="outline" aria-expanded={open} aria-controls="link-preferences" onClick={() => setOpen((was) => !was)} className={ACTION}>
                {LINK_COPY.preferences}
              </Button>
              <Preferences open={open} onRecord={preferences} held={held} onSaved={onSaved} />
            </>
          )}
          {canClose && <CloseFile onClosed={onClosed} />}
        </div>
      )}
      {line && <p className="meta">{line}</p>}
      {privacyUrl && (
        <p className="meta">
          <a href={privacyUrl} rel="noopener noreferrer" className="inline-flex min-h-6 items-center underline underline-offset-4 hover:text-foreground">
            {LINK_COPY.privacy}
          </a>
        </p>
      )}
    </footer>
  );
}

/** Email me a new link (§13.1), on the dead-link page: the same answer whether or not anything was sent, so it says nothing about the link. */
export function NewLinkRequest() {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (sent) statusRef.current?.focus(); // the button that had focus goes away
  }, [sent]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const answer = await post("/new-link", {}, LINK_COPY.newLinkFailed).catch(() => ({ ok: false as const, message: LINK_COPY.newLinkFailed }));
    setBusy(false);
    if (!answer.ok) return setError(answer.message);
    setSent(true);
  }

  return (
    <div className="mt-4 flex flex-col gap-4">
      {!sent && (
        <form method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
          <p>{LINK_COPY.newLinkLead}</p>
          <div>
            <Button type="submit" disabled={busy} className={ACTION}>
              {LINK_COPY.newLinkButton}
            </Button>
          </div>
        </form>
      )}
      <div ref={statusRef} tabIndex={-1} role="status" className="flex flex-col gap-1">
        {sent ? (
          <>
            <h2 className="section-title">{LINK_COPY.newLinkSentTitle}</h2>
            <p>{LINK_COPY.newLinkSent}</p>
          </>
        ) : (
          error && <p className="text-sm text-destructive">{error}</p>
        )}
      </div>
    </div>
  );
}
