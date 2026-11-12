"use client";

import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { ActionResult } from "@/lib/actions/result";

// State for a form that calls a server action: busy flag, form-level error, per-field errors.
// Attach `formRef` to the <form>; after a failed submit, focus moves to the first field in error.
export function useSubmit() {
  const formRef = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (Object.keys(fieldErrors).length > 0) formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [fieldErrors]);

  // Returns the action's data, or null when it failed (the failure is then in `error` and `fieldErrors`).
  // `leaving`: the caller navigates away on success, so the form stays busy and cannot be sent twice.
  async function submit<T>(run: () => Promise<ActionResult<T>>, leaving = false): Promise<T | null> {
    setBusy(true);
    setError(null);
    setFieldErrors({});
    try {
      const result = await run();
      if (result.ok) {
        if (!leaving) setBusy(false);
        return result.data;
      }
      setError(result.error);
      setFieldErrors(result.fieldErrors ?? {});
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    }
    setBusy(false);
    return null;
  }

  return { formRef, busy, error, fieldErrors, submit };
}

// QF-6 (QA-3 row 1, GETPAID-F01; fix round 1): for a form whose submit button sends something to a contact or records something for good,
// `onKeyDown={stopEnterSubmit}`. Enter in a field is the browser's implicit submission, a click on the form's first submit button whose
// submit names that button as its submitter too (Chromium, Firefox and WebKit), so only the key itself can be told apart: Enter in an input
// or on a dropdown is cancelled. A press of a button, a textarea's new line and an input method's Enter go on.
export function stopEnterSubmit(event: KeyboardEvent<HTMLFormElement>) {
  const target = event.target;
  if (event.key === "Enter" && !event.nativeEvent.isComposing && (target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) event.preventDefault();
}
