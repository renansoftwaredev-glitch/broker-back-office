"use client";

import { Check, ChevronDown, ListChecks, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { SidebarContent } from "@/components/app-sidebar";
import { CommandPalette } from "@/components/command-palette";
import { NotificationBell } from "@/components/notification-bell";
import { SignOutButton } from "@/components/sign-out-button";
import { StatusBadge } from "@/components/status-badge";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { setTheme } from "@/lib/actions/theme";
import { currentClient, monogram, showDemoBadge, type SidebarClient } from "@/lib/shell";

// The neutral "Demo data" badge says in words that the page shows the demo workspace, so nobody takes the sample data for real
// (showDemoBadge: the current client's agency on a client page; on HQ and the other agency pages, only when every listed client is demo).
// Everywhere: Find anything (the palette, Task 96c) and My tasks with the user's open tasks (`tasks`; null when they could not be counted).
export function TopBar({ email, clients, offer, owner, tasks }: { email: string; clients: SidebarClient[]; offer: boolean; owner: boolean; tasks: number | null }) {
  const pathname = usePathname();
  const demo = showDemoBadge(pathname, clients);
  return (
    <header className="flex h-16 shrink-0 items-center gap-2 border-b bg-card px-4 text-card-foreground md:gap-3 md:px-8">
      <MobileNav clients={clients} offer={offer} owner={owner} />
      {/* Below 768 px the sidebar (and its switcher) is in the sheet: the bar names the client the page belongs to. */}
      <span className="min-w-0 flex-1 truncate font-semibold md:hidden">{currentClient(pathname, clients)?.name}</span>
      <CommandPalette clients={clients} offer={offer} owner={owner} />
      <div className="ml-auto flex shrink-0 items-center gap-1 md:gap-2">
        {demo && <StatusBadge status="Demo data" />}
        <Link
          href="/tasks"
          aria-current={pathname === "/tasks" ? "page" : undefined}
          className="flex h-9 items-center gap-2 rounded-md px-2 text-sm font-medium transition-colors hover:bg-accent aria-[current=page]:bg-accent"
        >
          <ListChecks aria-hidden="true" className="size-4 shrink-0" />
          <span className="max-lg:sr-only">My tasks</span>
          {!!tasks && (
            <>
              <span aria-hidden="true" className="min-w-5 rounded-full bg-brand-soft px-1.5 text-center text-xs leading-5 font-semibold text-brand-strong tabular-nums">
                {tasks}
              </span>
              <span className="sr-only"> ({tasks} open)</span>
            </>
          )}
        </Link>
        <NotificationBell />
        <UserMenu email={email} />
      </div>
    </header>
  );
}

// Below 768 px the sidebar is not on the page; this button opens it as a sheet. A native modal <dialog> brings Escape, the focus trap and
// the return of focus to this button. `open:flex` (never a plain display class) keeps the closed dialog out of the page.
function MobileNav({ clients, offer, owner }: { clients: SidebarClient[]; offer: boolean; owner: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();
  useEffect(() => dialog.current?.close(), [pathname]);
  // The sheet is for narrow screens: a modal dialog left open while the window grows would keep the page behind it inert.
  useEffect(() => {
    const wide = window.matchMedia("(min-width: 768px)");
    const close = (event: MediaQueryListEvent) => event.matches && dialog.current?.close();
    wide.addEventListener("change", close);
    return () => wide.removeEventListener("change", close);
  }, []);
  return (
    <>
      <Button type="button" variant="ghost" size="icon" aria-label="Open navigation" className="md:hidden" onClick={() => dialog.current?.showModal()}>
        <Menu aria-hidden="true" />
      </Button>
      <dialog
        ref={dialog}
        aria-label="Navigation"
        // A click on the backdrop lands on the dialog itself; a click on a link closes the sheet even when it stays on the same page.
        onClick={(event) => {
          if (event.target === event.currentTarget || (event.target as HTMLElement).closest("a")) dialog.current?.close();
        }}
        className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-72 max-w-[85vw] overflow-hidden border-0 border-r border-sidebar-border bg-sidebar p-0 text-sidebar-foreground [--ring:var(--sidebar-ring)] backdrop:bg-foreground/50 open:flex open:flex-col md:hidden"
      >
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Close navigation"
          className="absolute top-4 right-3 z-10 text-sidebar-foreground not-disabled:hover:bg-sidebar-accent not-disabled:hover:text-sidebar-accent-foreground"
          onClick={() => dialog.current?.close()}
        >
          <X aria-hidden="true" />
        </Button>
        <SidebarContent clients={clients} rail={false} offer={offer} owner={owner} />
      </dialog>
    </>
  );
}

function UserMenu({ email }: { email: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [dark, setDark] = useState(false);
  const [pending, setPending] = useState(false);
  // The number of the failure that is on screen. A second failure with the same words is a new alert (the key changes), so a screen
  // reader announces it again; an alert whose text stays the same is announced once.
  const [problem, setProblem] = useState<number | null>(null);
  const failures = useRef(0);

  // The menu stays open on a failure, so the message is where the user is looking. The buttons are off while the change is sent, so one
  // click is one request.
  async function choose(theme: "light" | "dark") {
    setPending(true);
    try {
      await setTheme(theme);
    } catch (error) {
      console.error("could not change the theme", { code: error instanceof Error ? error.name : "UNKNOWN" }); // the code only: never the message
      setProblem(++failures.current);
      return;
    } finally {
      setPending(false);
    }
    setOpen(false);
    router.refresh(); // the root layout reads the cookie, so the page re-renders with the other theme
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setDark(document.documentElement.classList.contains("dark")); // read when opened, never during render
          setProblem(null);
        }
        setOpen(next);
      }}
    >
      <PopoverTrigger className="flex h-10 items-center gap-2 rounded-md px-2 text-sm transition-colors hover:bg-accent aria-expanded:bg-accent">
        <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-full bg-secondary text-xs font-medium text-secondary-foreground">
          {monogram(email.split("@")[0]!.replace(/[^a-z0-9]+/gi, " ")) || "?"}
        </span>
        <span className="max-w-48 truncate max-md:sr-only">{email}</span>
        <ChevronDown aria-hidden="true" className="size-4 text-muted-foreground max-md:hidden" />
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Account" className="w-64 gap-3 p-3">
        <p className="text-sm font-medium break-all">{email}</p>
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground">Theme</span>
          <div className="flex gap-1">
            {(["light", "dark"] as const).map((theme) => {
              const pressed = dark === (theme === "dark");
              return (
                <Button
                  key={theme}
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-pressed={pressed}
                  aria-describedby={problem === null ? undefined : "theme-error"}
                  disabled={pending}
                  className="aria-pressed:bg-accent"
                  onClick={() => choose(theme)}
                >
                  {pressed && <Check aria-hidden="true" />}
                  {theme === "dark" ? "Dark" : "Light"}
                </Button>
              );
            })}
          </div>
        </div>
        <FormError key={problem} id="theme-error" message={problem === null ? null : "Could not change the theme. Try again."} />
        <SignOutButton />
      </PopoverContent>
    </Popover>
  );
}
