"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Modal } from "@/components/calendars/shared";
import type { OptOutKey, OptOutWords } from "@/components/funding/consent-words";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { stopCalls, stopFundingEmails, stopSharing, stopTexts } from "@/lib/actions/consents";

const ACTIONS = { emails: stopFundingEmails, texts: stopTexts, calls: stopCalls, sharing: stopSharing } as const;
const PHONE = "max-md:h-11 max-md:w-full"; // a phone action button is 44 px tall

export type OptOutItem = { key: OptOutKey; words: OptOutWords; done: string | null }; // done: the line shown instead of its button

// The consent card's four opt-outs (Task F1-7, funding spec §7.2), on F1-1's actions. Each asks first in a modal dialog that says what
// stops (a mis-click would stop a client's texts or lender sharing at once, ruling EN660); Cancel and Escape give focus back to its button.
// Once recorded, the card is read again, so the new state shows, and focus moves to the line that says it (the button is gone then).
// A refusal shows its message in the dialog, and the card is read again too: what was recorded before a refusal stays (F1-1), so the card
// shows what the database holds (review M1). An opt-out already in force shows its words instead of a button. While the action runs,
// Escape, Close and Cancel leave the dialog open (Task F1-7b, C426); should it close anyway, a refusal shows on the card instead, and no other
// opt-out can start until it answers (C436).
export function ConsentOptOuts({ contactId, items }: { contactId: number; items: OptOutItem[] }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const said = useRef<HTMLParagraphElement>(null);
  const [chosen, setChosen] = useState<OptOutItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null); // a refusal that came once the dialog had closed
  const [status, setStatus] = useState("");

  function ask(item: OptOutItem) {
    // the title and what stops are in the dialog before it opens, so a screen reader says them as it opens (review M4)
    flushSync(() => {
      setChosen(item);
      setError(null);
      setRefused(null);
    });
    dialog.current?.showModal();
  }

  const fail = (message: string) => (dialog.current?.open ? setError(message) : setRefused(message));

  // Closed after a refusal partway, its button may be gone (that opt-out is in force now): focus goes to the line that says so
  function closed() {
    const now = items.find((i) => i.key === chosen?.key)?.done;
    if (now && (document.activeElement === null || document.activeElement === document.body)) {
      setStatus(now);
      said.current?.focus();
    }
  }

  async function confirm() {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    try {
      const result = await ACTIONS[chosen.key](contactId);
      if (!result.ok) {
        fail(result.error);
        return;
      }
      dialog.current?.close();
      setStatus(chosen.words.done);
      said.current?.focus();
    } catch {
      fail("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
      router.refresh();
    }
  }

  return (
    <div className="flex flex-col gap-3 border-t pt-4">
      <h3 className="text-sm font-semibold">Record an opt-out</h3>
      <p className="meta">When they ask to stop, record it here. It takes effect at once.</p>
      <ul aria-label="Opt-outs" className="flex flex-wrap gap-2">
        {items.map((item) => (
          <li key={item.key} className="max-md:w-full">
            {item.done !== null ? (
              <span className="inline-flex min-h-9 items-center text-sm text-muted-foreground">{item.done}</span>
            ) : (
              // disabled while an opt-out runs, so no second one starts and its answer never lands in another's dialog (C436, F1-7b review M1)
              <Button type="button" variant="outline" className={PHONE} disabled={busy} onClick={() => ask(item)}>
                {item.words.label}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <p ref={said} role="status" tabIndex={-1} className="text-sm">
        {status}
      </p>
      <FormError id="opt-out-refused" message={refused} />
      <Modal dialog={dialog} title={chosen?.words.title ?? ""} sub={chosen?.words.body} onClose={closed} busy={busy}>
        <div className="flex flex-col gap-3 px-5 pb-5 max-md:px-4">
          <FormError id="opt-out-error" message={error} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" className={PHONE} disabled={busy} onClick={() => dialog.current?.close()}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" className={PHONE} disabled={busy} onClick={confirm}>
              {chosen?.words.action}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
