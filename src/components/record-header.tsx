"use client";

import { EllipsisVertical, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { CloseProvider } from "@/components/collapsible";
import { PageHeader } from "@/components/page-header";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** A form the header opens under itself: its button's words (`label`), the panel's title, and the form. */
export type HeaderPanel = { key: string; label: string; title: string; icon?: ReactNode; content: ReactNode };
/** A rare action in the ⋮ menu: it opens one of the panels (`panel`) or runs `run` (Delete opens its own confirmation). */
export type HeaderMenuItem = { label: string; panel?: string; run?: () => void; destructive?: boolean };

// The header of a contact's or a deal's page (Task 98-2b, 98-2c; audit S5, S10): the things people come to do are buttons ("Send a
// message" first, the page's primary; on a phone it is pinned to the bottom of the screen), and rare or destructive actions (Edit, Change
// time zone, Delete) wait in a ⋮ menu. A button or menu item that opens a form shows it in one panel right under the header and moves focus
// to its first field; Close, or the form's own save (useCloseCollapsible), closes it and returns focus to what opened it. One control per
// form, with no reliance on a browser opening a closed <details> (the batch 1 Incidents lesson).
export function RecordHeader({
  title,
  back,
  intro,
  meta,
  primary,
  buttons = [],
  panels,
  menu = [],
  menuLabel,
  extra,
  phoneFull = false,
}: {
  title: string;
  back?: { href: string; label: string }; // a list page (Lenders, Partners: Task 98-3) has none
  intro?: ReactNode;
  meta?: ReactNode;
  primary?: string; // the panel key of the primary button
  buttons?: string[]; // the panel keys of the outline buttons after it
  panels: HeaderPanel[];
  menu?: HeaderMenuItem[];
  menuLabel: string; // the ⋮ button's name: "More actions for Tasha Pemberton"
  extra?: ReactNode; // a primary action that is not a panel (the deal page's "Move to …")
  phoneFull?: boolean; // the outline buttons full width and 44 px on a phone (the funding deal page, F1-6a fix round 1, EN654 (j))
}) {
  const [open, setOpen] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // a menu item opened a panel or a dialog: the menu must not take focus back to ⋮ when it closes (the panel's field or the dialog has it)
  const handoff = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const panel = panels.find((p) => p.key === open);

  useEffect(() => {
    if (open) box.current?.querySelector<HTMLElement>("input:not([type=hidden]), textarea, select")?.focus();
  }, [open]);

  // A link to "#panel-<key>" on the page opens that panel (Task 98-3 review m1: the readiness card's "Edit deal"); focus goes back to the
  // link on Close. The fragment is then taken off the address, so the same link works again.
  const keys = panels.map((p) => p.key).join(" ");
  useEffect(() => {
    const fromHash = () => {
      const key = window.location.hash.startsWith("#panel-") ? window.location.hash.slice("#panel-".length) : "";
      if (!key || !keys.split(" ").includes(key)) return;
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setOpen(key);
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      box.current?.scrollIntoView({ block: "start" });
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, [keys]);

  const show = (key: string, from: HTMLElement | null) => {
    opener.current = from;
    setOpen(open === key ? null : key);
  };
  const close = () => {
    setOpen(null);
    queueMicrotask(() => opener.current?.focus());
  };
  // a dialog (Delete) remembers what had focus when it opened and gives it back on close: that is ⋮, not the menu item that goes away
  const pick = (item: HeaderMenuItem) => {
    handoff.current = true;
    if (item.panel) show(item.panel, trigger.current);
    else {
      trigger.current?.focus();
      item.run?.();
    }
  };
  const button = (key: string, isPrimary: boolean) => {
    const p = panels.find((x) => x.key === key);
    if (!p) return null;
    return (
      <Button
        key={key}
        type="button"
        variant={isPrimary ? "default" : "outline"}
        aria-expanded={open === key}
        aria-controls="record-panel"
        onClick={(event) => show(key, event.currentTarget)}
        {...(isPrimary
          ? { "data-pinned-bar": true, className: "max-md:fixed max-md:inset-x-4 max-md:bottom-4 max-md:z-20 max-md:h-12 max-md:shadow-md" }
          : phoneFull
            ? { className: "max-md:h-11 max-md:w-full" }
            : {})}
      >
        {p.icon}
        {p.label}
      </Button>
    );
  };

  return (
    <>
      <PageHeader
        className={phoneFull ? "max-md:[&_[data-slot=page-actions]]:w-full" : undefined}
        back={back}
        title={title}
        intro={intro}
        meta={meta}
        actions={
          (extra || primary || buttons.length > 0) && (
            <>
              {extra}
              {primary && button(primary, true)}
              {buttons.map((key) => button(key, false))}
            </>
          )
        }
        menu={
          menu.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger ref={trigger} aria-label={menuLabel} title={menuLabel} className={buttonVariants({ variant: "ghost", size: "icon" })}>
                <EllipsisVertical aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="w-56 max-w-(--available-width)"
                finalFocus={() => {
                  const keep = !handoff.current;
                  handoff.current = false;
                  return keep;
                }}
              >
                <DropdownMenuGroup>
                  {menu.filter((item) => !item.destructive).map((item) => (
                    <DropdownMenuItem key={item.label} onClick={() => pick(item)}>
                      {item.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
                {menu.some((item) => item.destructive) && <DropdownMenuSeparator />}
                {menu.filter((item) => item.destructive).map((item) => (
                  <DropdownMenuItem key={item.label} variant="destructive" onClick={() => pick(item)}>
                    {item.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )
        }
      />
      {/* the hidden attribute on a box with no display class of its own, so the card's styles cannot override it */}
      <div ref={box} id="record-panel" hidden={!panel}>
        {panel && (
          <section aria-labelledby="record-panel-title" className="card flex max-w-3xl flex-col gap-3 p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 id="record-panel-title" className="section-title">{panel.title}</h2>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Close" title="Close" onClick={close}>
                <X aria-hidden="true" />
              </Button>
            </div>
            <CloseProvider close={close}>{panel.content}</CloseProvider>
          </section>
        )}
      </div>
    </>
  );
}
