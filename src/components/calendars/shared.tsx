"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useId, useRef } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import type { listCalendars } from "@/lib/actions/calendars";
import type { ActionResult } from "@/lib/actions/result";
import { swatchOf, type Tab, TABS } from "@/lib/calendars/words";
import type { TeamMember } from "@/lib/team/users";
import { cn } from "cn";

// Settings → Calendars (Task R5a-2): what the tabs share. The rows are listCalendars' (read through row-level security).
export type Listed = Extract<Awaited<ReturnType<typeof listCalendars>>, { ok: true }>["data"];
export type CalendarRow = Listed["calendars"][number];
export type ServiceRow = Listed["services"][number];
export type ScheduleRow = Listed["schedules"][number];
export type GroupRow = Listed["groups"][number]; // Task R5c-1
export type HoursRow = { weekday: number; opens: string; closes: string };
export type Team = TeamMember[];

/** The business's hours a new schedule starts from (EN372); Monday to Friday 9 to 5 when the business has set none. */
export const startingHours = (business: HoursRow[]): HoursRow[] =>
  business.length > 0 ? business : [1, 2, 3, 4, 5].map((weekday) => ({ weekday, opens: "09:00", closes: "17:00" }));

export const emailOf = (team: Team, userId: string | null): string => (userId ? (team.find((m) => m.userId === userId)?.email ?? "Someone no longer on this client") : "");

/** A calendar's colour as a small square; the name beside it always says which calendar it is. */
export function Swatch({ color, className }: { color: string; className?: string }) {
  return <span aria-hidden="true" className={cn("inline-block size-3 shrink-0 rounded-[3px]", className)} style={{ background: swatchOf(color) }} />;
}

/** Opens a dialog as a modal, once (an effect that runs twice in development must not open it twice). */
export function openModal(dialog: RefObject<HTMLDialogElement | null>) {
  if (dialog.current && !dialog.current.open) dialog.current.showModal();
}

/**
 * A native modal dialog (focus stays inside it; Escape closes it; it gives focus back to what opened it), with a title, an optional line
 * under it and a Close button. `dialog`: the ref the opener calls showModal() on. `busy`: while an action runs, Escape and Close leave it
 * open, so the action's answer lands in it (Task F1-7b, C426).
 */
export function Modal({ dialog, title, sub, children, onClose, wide = false, busy = false }: {
  dialog: RefObject<HTMLDialogElement | null>;
  title: string;
  sub?: ReactNode;
  children: ReactNode;
  onClose?: () => void;
  wide?: boolean;
  busy?: boolean;
}) {
  const id = useId();
  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      aria-describedby={sub ? `${id}-sub` : undefined}
      // React passes a nested dialog's close up the tree (F2-H: the consent's Send dialog inside the package's): only this one's counts
      onClose={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
      className={cn(
        "m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-1rem)] overflow-y-auto rounded-lg border bg-popover p-0 text-left text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]",
        wide ? "max-w-xl" : "max-w-lg",
      )}
    >
      <div className="flex items-start justify-between gap-4 px-5 pt-5 pb-4 max-md:px-4">
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="font-heading text-xl leading-7 font-semibold [overflow-wrap:anywhere]">{title}</h2>
          {sub && <div id={`${id}-sub`} className="meta">{sub}</div>}
        </div>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Close" title="Close" disabled={busy} onClick={() => dialog.current?.close()}>
          <X aria-hidden="true" />
        </Button>
      </div>
      {children}
    </dialog>
  );
}

const tabId = (tab: Tab) => `calendar-tab-${tab}`;

// The tabs (WAI-ARIA tabs: arrow keys, Home and End move between them, Tab goes into the panel), as links: each tab is its own address
// (?tab=services), so a tab can be bookmarked and the page reads only once per tab.
export function CalendarTabs({ base, current, counts }: { base: string; current: Tab; counts: Partial<Record<Tab, number>> }) {
  return (
    <div role="tablist" aria-label="Calendar settings" onKeyDown={arrowKeys} className="flex gap-6 overflow-x-auto border-b [scrollbar-width:none]">
      {TABS.map((tab) => {
        const on = tab.key === current;
        const n = counts[tab.key];
        return (
          <Link
            key={tab.key}
            id={tabId(tab.key)}
            role="tab"
            aria-selected={on}
            aria-controls="calendar-panel"
            tabIndex={on ? 0 : -1}
            href={tab.key === "calendars" ? base : `${base}?tab=${tab.key}`}
            scroll={false}
            className={cn(
              "inline-flex min-h-11 items-center gap-1.5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-offset-[-2px]",
              on && "text-foreground shadow-[inset_0_-2px_0_var(--foreground)]",
            )}
          >
            {tab.words}
            {n !== undefined && (
              <span className="min-w-5 rounded-full bg-secondary px-1.5 text-center text-[0.6875rem] leading-[1.125rem] font-semibold text-muted-foreground tabular-nums">
                {n}
              </span>
            )}
          </Link>
        );
      })}
    </div>
  );
}

function arrowKeys(event: KeyboardEvent<HTMLDivElement>) {
  const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')];
  const at = tabs.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  tabs[(next + tabs.length) % tabs.length]?.focus();
}

/** The page's title and its line, with the tab's main action (New calendar) on its right, as the mockup draws it. */
export function CalendarsHead({ intro, children }: { intro: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h2 id="calendars-title" className="font-heading text-[1.375rem] leading-[1.875rem] font-semibold tracking-[-0.008em]">
          Calendars
        </h2>
        <p className="mt-1 max-w-[62ch] text-[0.9375rem] leading-6 text-muted-foreground">{intro}</p>
      </div>
      {children}
    </div>
  );
}

/** The open tab's panel, named by its tab. */
export function Panel({ tab, children }: { tab: Tab; children: ReactNode }) {
  return (
    <div role="tabpanel" id="calendar-panel" aria-labelledby={tabId(tab)} className="flex min-w-0 flex-col gap-4">
      {children}
    </div>
  );
}

/**
 * Delete asks first (the house rule for a destructive ⋮ item). It opens as it mounts; the dialog remembers ⋮ (RowMenu's `opens`), so Cancel
 * gives focus back to it. A refusal (a schedule a calendar books on) shows in the dialog; after a delete the page is read again.
 */
export function ConfirmDelete({ title, body, action, run, onClosed, onDeleted }: {
  title: string; body: string; action: string; run: () => Promise<ActionResult<unknown>>; onClosed: () => void; onDeleted: () => void;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const { busy, error, submit } = useSubmit();
  useEffect(() => openModal(dialog), []);
  async function onDelete() {
    if ((await submit(run)) === null) return;
    dialog.current?.close();
    onDeleted();
    router.refresh();
  }
  return (
    <Modal dialog={dialog} title={title} onClose={onClosed}>
      <div className="flex flex-col gap-3 px-5 pb-5 max-md:px-4">
        <p className="text-sm">{body}</p>
        <FormError id="confirm-delete-error" message={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={onDelete}>
            {action}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
