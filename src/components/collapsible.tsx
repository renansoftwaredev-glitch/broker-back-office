"use client";

import { ChevronRight } from "lucide-react";
import { createContext, type ReactNode, useContext, useEffect, useRef } from "react";

const CloseContext = createContext<() => void>(() => {});

// A form (or other detail) that starts closed, so the page is not a long stack of open forms. Native <details>: keyboard operable.
// A form inside calls the function from useCloseCollapsible() once it has saved: the disclosure closes and focus returns to its summary.
// By default it is a card of its own. `flat` is for one that already sits inside a card: no border, background, shadow or padding of its
// own, just the summary and its content (the keyboard focus outline is the page's, drawn on the summary).
// `label`, when given, is the summary's accessible name in place of its visible title (it must start with that title, WCAG 2.5.3): for many
// disclosures with one short title in a list, such as each task's "Edit" (Task 86).
// `open`, when it turns true, opens it, and never closes it (F2-2a fix round 1, EN883 M4: a folded part of a form opens when one of its
// fields is refused, so the field shows and takes focus; what the person opened stays open). `id`: the <details> element's, for a press
// elsewhere on the page that opens this one (F2-2b: the several-lenders dialog's Open the package).
export function Collapsible({ title, label, flat = false, open, id, children }: { title: string; label?: string; flat?: boolean; open?: boolean; id?: string; children: ReactNode }) {
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (open && details.current) details.current.open = true;
  }, [open]);
  const close = () => {
    if (details.current) details.current.open = false;
    details.current?.querySelector("summary")?.focus();
  };
  return (
    <details ref={details} id={id} className={flat ? "group" : "card group p-4"}>
      <summary aria-label={label} className={`flex cursor-pointer list-none items-center gap-2 font-medium [&::-webkit-details-marker]:hidden${flat ? " min-h-7 rounded-sm" : ""}`}>
        {/* turned by its own <details> only, so a closed one inside an open one keeps its arrow (F1-6a fix round 1: a lender's row holds
            its submissions' disclosures) */}
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 [details[open]>summary>&]:rotate-90" />
        {title}
      </summary>
      <div className={flat ? "mt-3" : "mt-4"}>
        <CloseContext value={close}>{children}</CloseContext>
      </div>
    </details>
  );
}

export const useCloseCollapsible = () => useContext(CloseContext);

/** For a form shown some other way than in a Collapsible (a page header's panel, Task 98-2b): `close` is what the form calls once saved. */
export function CloseProvider({ close, children }: { close: () => void; children: ReactNode }) {
  return <CloseContext value={close}>{children}</CloseContext>;
}
