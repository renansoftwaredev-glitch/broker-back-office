"use client";

import { PanelRight, X } from "lucide-react";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";

// The inbox's contact pane (Task R4a-1): its own column from 1280 px; below that it sits behind "Details" in the thread's header, a panel
// over the thread's right side (the whole card on a phone) that Close or Escape puts away, with focus back on Details.
const Open = createContext<{ open: boolean; setOpen: (open: boolean) => void }>({ open: false, setOpen: () => {} });

export function InboxDetails({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <Open value={{ open, setOpen }}>{children}</Open>;
}

const PANE_ID = "conversation-details";

export function DetailsButton() {
  const { open, setOpen } = useContext(Open);
  return (
    <Button variant="outline" size="sm" className="xl:hidden" aria-expanded={open} aria-controls={PANE_ID} data-slot="details-button" onClick={() => setOpen(!open)}>
      <PanelRight aria-hidden="true" />
      Details
    </Button>
  );
}

export function DetailsPane({ label, children }: { label: string; children: ReactNode }) {
  const { open, setOpen } = useContext(Open);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) close.current?.focus();
  }, [open]);
  const shut = () => {
    setOpen(false);
    document.querySelector<HTMLButtonElement>('[data-slot="details-button"]:not([hidden])')?.focus();
  };
  return (
    <aside
      id={PANE_ID}
      aria-label={label}
      onKeyDown={(event) => event.key === "Escape" && open && shut()}
      className={cn(
        "min-h-0 overflow-y-auto bg-card xl:static xl:flex xl:border-l",
        open ? "absolute inset-y-0 right-0 z-10 flex w-full flex-col border-l shadow-lg md:w-80" : "hidden",
      )}
    >
      <div className="flex w-full flex-col">
        {open && (
          <div className="flex justify-end px-3 pt-3 xl:hidden">
            <Button ref={close} variant="ghost" size="sm" onClick={shut}>
              <X aria-hidden="true" />
              Close details
            </Button>
          </div>
        )}
        {children}
      </div>
    </aside>
  );
}
