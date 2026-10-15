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
export function FilterForm({ action, label, filtered = false, children, className = "" }: {
  action: string;
  label: string;
  filtered?: boolean;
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
        if (target.type === "text" || target.type === "search") timer.current = setTimeout(send, TYPING_MS);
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
            for (const field of fields) field.value = "";
            fields[0]?.focus(); // this button goes once nothing is filtered, so focus waits in the first field (WCAG 2.4.3)
            send();
          }}
        >
          Clear filters
        </Button>
      )}
    </Form>
  );
}
