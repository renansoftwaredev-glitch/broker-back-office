"use client";

import { ChevronRight } from "lucide-react";
import { createContext, type ReactNode, useContext, useRef } from "react";

const CloseContext = createContext<() => void>(() => {});

// A form (or other detail) that starts closed, so the page is not a long stack of open forms. Native <details>: keyboard operable.
// A form inside calls the function from useCloseCollapsible() once it has saved: the disclosure closes and focus returns to its summary.
export function Collapsible({ title, children }: { title: string; children: ReactNode }) {
  const details = useRef<HTMLDetailsElement>(null);
  const close = () => {
    if (details.current) details.current.open = false;
    details.current?.querySelector("summary")?.focus();
  };
  return (
    <details ref={details} className="card group p-4">
      <summary className="flex cursor-pointer list-none items-center gap-2 font-medium [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 group-open:rotate-90" />
        {title}
      </summary>
      <div className="mt-4">
        <CloseContext value={close}>{children}</CloseContext>
      </div>
    </details>
  );
}

export const useCloseCollapsible = () => useContext(CloseContext);
