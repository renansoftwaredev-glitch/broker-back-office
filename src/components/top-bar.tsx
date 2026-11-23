"use client";

import { Check, ChevronDown, ListChecks, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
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
// Below 768 px (Task 96 review I1) the bar holds the menu button, the client's whole name (it wraps, never cut: on a phone it is the only
// sign of which client the page acts on), Find anything and the Demo data badge; My tasks, the alerts and the account move into the sheet.
// Each of those is mounted once, where it is shown (useWide), so there is one alerts poll and one live region.
// `clients`: null when the shell read failed (the sheet's sidebar then keeps a client page's menu; everything else reads it as empty).
export function TopBar({ email, clients, offer, owner, demoLine, tasks, navGroups }: {
  email: string;
  clients: SidebarClient[] | null;
  offer: boolean;
  owner: boolean;
  demoLine: boolean;
  tasks: number | null;
  navGroups: Record<string, boolean>; // the menu's folded and opened groups (UI-1), for the sheet's menu
}) {
  const pathname = usePathname();
  const listed = clients ?? [];
  const demo = showDemoBadge(pathname, listed);
  const wide = useWide();
  return (
    <header className="flex min-h-16 shrink-0 items-center gap-2 border-b bg-card px-4 py-2 text-card-foreground md:h-16 md:gap-3 md:px-8 md:py-0">
      <MobileNav clients={clients} offer={offer} owner={owner} demoLine={demoLine} tasks={tasks} email={email} wide={wide} navGroups={navGroups} />
      <BarTitle pathname={pathname} client={currentClient(pathname, listed)?.name} wide={wide} />
      <CommandPalette clients={listed} offer={offer} owner={owner} demoLine={demoLine} />
      <div className="flex shrink-0 items-center gap-1 md:ml-auto md:gap-2">
        {demo && <StatusBadge status="Demo data" />}
        {/* Task R4b-4: on a client's pages its layout puts the phone button here (TopBarDialer), at every width */}
        <div data-slot="top-bar-phone" className="contents" />
        {/* max-md:hidden: the server draws this group before it knows the width, and a phone must not show it until hydration hides it */}
        {wide && (
          <div className="flex items-center gap-1 max-md:hidden md:gap-2">
            <TasksLink tasks={tasks} />
            <NotificationBell />
            <UserMenu email={email} />
          </div>
        )}
      </div>
    </header>
  );
}

// Below 768 px (Task 98-2f, audit S11): the page's own title (its PageHeader h1) on the first line and the client's whole name under it,
// so a phone says both where you are and which client the page acts on. On a client's Home (its h1 is the client's name) and on agency pages the
// client line alone shows, as before. The title is read from the page after each navigation and kept in step when the page changes it
// (a renamed deal); it is hidden from screen readers, which reach the h1 itself.
function BarTitle({ pathname, client, wide }: { pathname: string; client: string | undefined; wide: boolean }) {
  const [title, setTitle] = useState<string | null>(null);
  const home = /^\/clients\/\d+\/?$/.test(pathname);
  useEffect(() => {
    if (wide) return; // the line shows on a phone only, so a wide screen does not watch the page (98-2 review M-9)
    const main = document.querySelector("main");
    const read = () => setTitle(home ? null : (document.querySelector('[data-slot="page-header"] h1')?.textContent?.trim() || null));
    read();
    if (!main) return;
    const watch = new MutationObserver(read);
    watch.observe(main, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, [pathname, home, wide]);
  const shown = title && title !== client ? title : null;
  return (
    <span className="flex min-w-0 flex-1 flex-col md:hidden">
      {shown && (
        <span data-slot="bar-title" aria-hidden="true" className="truncate text-sm leading-5 font-semibold">
          {shown}
        </span>
      )}
      <span data-slot="bar-client" className={`[overflow-wrap:anywhere] ${shown ? "text-xs leading-4 text-muted-foreground" : "text-sm leading-5 font-semibold"}`}>
        {client}
      </span>
    </span>
  );
}

// 768 px and up. The server draws the wide bar; a phone switches after hydration (useSyncExternalStore's server snapshot).
const WIDE = "(min-width: 768px)";
function useWide(): boolean {
  return useSyncExternalStore(
    (change) => {
      const query = window.matchMedia(WIDE);
      query.addEventListener("change", change);
      return () => query.removeEventListener("change", change);
    },
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
}

// My tasks with the open count; `ink`: drawn on the sidebar's ink (in the sheet).
function TasksLink({ tasks, ink = false }: { tasks: number | null; ink?: boolean }) {
  const pathname = usePathname();
  return (
    <Link
      href="/tasks"
      aria-current={pathname === "/tasks" ? "page" : undefined}
      className={
        ink
          ? "flex h-11 flex-1 items-center gap-2 rounded-md px-3 text-sm font-medium hover:bg-sidebar-accent hover:text-sidebar-accent-foreground aria-[current=page]:bg-sidebar-accent"
          : "flex h-9 items-center gap-2 rounded-md px-2 text-sm font-medium transition-colors hover:bg-accent aria-[current=page]:bg-accent"
      }
    >
      <ListChecks aria-hidden="true" className="size-4 shrink-0" />
      <span className={ink ? undefined : "max-lg:sr-only"}>My tasks</span>
      {!!tasks && (
        <>
          <span aria-hidden="true" className="min-w-5 rounded-full bg-brand-soft px-1.5 text-center text-xs leading-5 font-semibold text-brand-strong tabular-nums">
            {tasks}
          </span>
          <span className="sr-only"> ({tasks} open)</span>
        </>
      )}
    </Link>
  );
}

// Below 768 px the sidebar is not on the page; this button opens it as a sheet. A native modal <dialog> brings Escape, the focus trap and
// the return of focus to this button. `open:flex` (never a plain display class) keeps the closed dialog out of the page.
function MobileNav({
  clients,
  offer,
  owner,
  demoLine,
  tasks,
  email,
  wide,
  navGroups,
}: {
  clients: SidebarClient[] | null;
  offer: boolean;
  owner: boolean;
  demoLine: boolean;
  tasks: number | null;
  email: string;
  wide: boolean;
  navGroups: Record<string, boolean>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  // the bell lives in the closed sheet below 768 px: a dot on the menu button keeps unread alerts in sight
  const [unread, setUnread] = useState(0);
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
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={!wide && unread ? `Open navigation, ${unread} unread ${unread === 1 ? "alert" : "alerts"}` : "Open navigation"}
        className="relative md:hidden"
        onClick={() => dialog.current?.showModal()}
      >
        <Menu aria-hidden="true" />
        {!wide && unread > 0 && <span aria-hidden="true" data-slot="unread-dot" className="absolute top-1.5 right-1.5 size-2.5 rounded-full border-2 border-card bg-primary" />}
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
        <div className="min-h-0 flex-1">
          <SidebarContent clients={clients} rail={false} offer={offer} owner={owner} demoLine={demoLine} navGroups={navGroups} />
        </div>
        {/* below 768 px: My tasks, the alerts and the account live here; their popups open inside the sheet */}
        {!wide && (
          <div ref={foot} className="flex shrink-0 items-center gap-1 border-t border-sidebar-border px-3 py-3 [--ring:var(--sidebar-ring)] [&_[data-slot=popover-trigger]]:text-sidebar-foreground [&_[data-slot=popover-trigger]:hover]:bg-sidebar-accent">
            <TasksLink tasks={tasks} ink />
            <NotificationBell container={foot} onUnread={setUnread} />
            <UserMenu email={email} container={foot} />
          </div>
        )}
      </dialog>
    </>
  );
}

function UserMenu({ email, container }: { email: string; container?: React.RefObject<HTMLElement | null> }) {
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
    document.documentElement.classList.toggle("dark", theme === "dark"); // the cookie is read by the theme script on the next page load (QF-4)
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
      <PopoverContent container={container} align="end" aria-label="Account" className="w-64 gap-3 p-3">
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
        {/* Task 98-1c: moved here from the foot of Agency HQ (setup words, not the owner's daily page) */}
        <details className="group text-sm">
          <summary className="flex min-h-8 cursor-pointer list-none items-center justify-between gap-2 rounded-sm text-muted-foreground [&::-webkit-details-marker]:hidden">
            Install the app on your phone
            <ChevronDown aria-hidden="true" className="size-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
          </summary>
          <p className="mt-1 text-sm">
            On iPhone, open this page in Safari, tap Share, then Add to Home Screen. On Android, open the Chrome menu and tap Install app.
          </p>
        </details>
        <SignOutButton />
      </PopoverContent>
    </Popover>
  );
}
