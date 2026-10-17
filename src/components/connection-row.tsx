"use client";

import { ChevronDown } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";

// One outside account on a client's Connections page (Task 98-4e, direction §3.5, C125): its name and what it does in one line, its status,
// and its action. `action`: a button that acts at once (Connect Google, which goes to Google's page). `toggle`: the words of the button that
// opens the rest under the row (Connect for a form that takes keys, Manage once there is a connection, Details for reading); its name ends
// with the account's name ("Connect Twilio texting"). The rest stays in the page while it is closed (hidden), so it keeps what was typed
// and stays open through the page's refresh after a save.
export function ConnectionRow({ name, icon, does, status, note, action, toggle, children }: {
  name: string;
  icon: ReactNode;
  does: string;
  status: ReactNode;
  note?: ReactNode;
  action?: ReactNode;
  toggle?: "Connect" | "Manage" | "Details" | null;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <li className="flex min-w-0 flex-col border-t first:border-t-0">
      <div className="grid grid-cols-[2.25rem_minmax(0,1fr)] items-center gap-x-4 gap-y-2 px-5 py-3.5 max-md:px-4 sm:grid-cols-[2.25rem_minmax(0,1fr)_auto_auto]">
        <span aria-hidden="true" className="row-span-3 flex size-9 items-center justify-center self-start rounded-md bg-secondary text-foreground sm:row-span-1 sm:self-center [&_svg]:size-4">
          {icon}
        </span>
        <div className="min-w-0">
          <h3 className="text-[0.9375rem] leading-5 font-semibold">{name}</h3>
          <p className="meta">{does}</p>
          {note}
        </div>
        <div className="col-start-2 row-start-2 justify-self-start sm:col-start-3 sm:row-start-1">{status}</div>
        <div className="col-start-2 row-start-3 flex flex-wrap items-center justify-start gap-2 empty:hidden sm:col-start-4 sm:row-start-1 sm:justify-end">
          {action}
          {toggle && (
            <Button type="button" variant={toggle === "Details" ? "ghost" : "outline"} aria-expanded={open} aria-controls={`${id}-body`} onClick={() => setOpen(!open)}>
              {toggle}
              <span className="sr-only">{toggle === "Details" ? ` for ${name}` : ` ${name}`}</span>
              <ChevronDown aria-hidden="true" className={`size-4 transition-transform motion-reduce:transition-none${open ? " rotate-180" : ""}`} />
            </Button>
          )}
        </div>
      </div>
      {toggle && (
        <div id={`${id}-body`} hidden={!open} className="flex min-w-0 flex-col gap-2 border-t border-dashed px-5 pt-4 pb-5 max-md:px-4 sm:pl-[4.75rem]">
          {children}
        </div>
      )}
    </li>
  );
}
