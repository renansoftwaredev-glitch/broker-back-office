"use client";

import Form from "next/form";
import { type ReactNode, useEffect, useRef, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";

const TYPING_MS = 400;
const noop = () => () => {};
type Field = HTMLInputElement | HTMLSelectElement;

// A filter bar that applies as you choose (Task 98-2, audit S6): a select or date applies at once, typed text after a short pause. It is a
// GET form (next/form: the filters stay in the address and the page is read again without a reload), so with no JavaScript its Apply button
// still sends it; once the page runs, that button goes. Only filters that are not personal data may live here (contact search stays a
// POST, R48). The form stays as it is while the page is read again, so focus stays in the field that applied it.
// `filtered`: a filter applies, so "Clear filters" shows; it empties every field and applies (hidden fields, such as a carried month, stay).
// `result`: what the filters found, in words, from the server (98-2 review I-2). It sits in a status line that stays on the page (only its
// text changes, as the form is never drawn anew), so a screen reader hears each new result; empty, it is kept for assistive tech only.
// `quiet`: the page shows the same news itself (an empty state when nothing matches), so the line is for assistive tech only.
export function FilterForm({ action, label, filtered = false, result = "", quiet = false, children, className = "" }: {
  action: string;
  label: string;
  filtered?: boolean;
  result?: string;
  quiet?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const form = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const running = useSyncExternalStore(noop, () => true, () => false);
  useEffect(() => () => clearTimeout(timer.current), []);
  const send = () => form.current?.requestSubmit();
  return (
    <Form
      ref={form}
      action={action}
      replace
      scroll={false}
      prefetch={false}
      aria-label={label}
      className={`flex flex-wrap items-end gap-3 ${className}`}
      onChange={(event) => {
        clearTimeout(timer.current);
        const target = event.target as unknown as HTMLInputElement; // the field that changed (the event bubbles up from it)
        // typed text, and a date being typed (each digit of a year can make a valid date: 98-2 review M-4), wait for a short pause
        if (target.type === "text" || target.type === "search" || target.type === "date") timer.current = setTimeout(send, TYPING_MS);
        else send();
      }}
    >
      {children}
      {!running && (
        <Button type="submit" variant="secondary">
          Apply
        </Button>
      )}
      {filtered && (
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            clearTimeout(timer.current);
            const fields = [...(form.current?.querySelectorAll<Field>("input:not([type=hidden]), select") ?? [])];
            // a checkbox is unticked, never emptied: its value is what it sends when ticked (the Grant Finder's status boxes, Task 21)
            for (const field of fields) if (field instanceof HTMLInputElement && (field.type === "checkbox" || field.type === "radio")) field.checked = false; else field.value = "";
            fields[0]?.focus(); // this button goes once nothing is filtered, so focus waits in the first field (WCAG 2.4.3)
            send();
          }}
        >
          Clear filters
        </Button>
      )}
      <p data-slot="filter-result" role="status" className={`meta basis-full empty:sr-only ${quiet ? "sr-only" : ""}`}>{result}</p>
    </Form>
  );
}
