"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useSubmit } from "@/components/use-submit";
import { markAllAlertsRead } from "@/lib/actions/alerts";
import { formatDateTime } from "@/lib/format";
import { loadBrowserSupabase } from "@/lib/supabase/lazy-browser";

// Team alerts (engine Task 82, ruling EN136: in the app only, no texts yet): the bell in the top bar, one alert's line, and "Mark all read".
// A member reads only their own alerts, of clients they reach (row-level security); a client in Deleted shows none.

export type AlertRow = {
  id: number;
  client_id: number;
  text: string;
  link: string | null;
  repeats: number;
  read_at: string | null;
  last_at: string;
  engine_key: string | null;
  clients: { name: string; timezone: string } | null;
};
const ALERT_COLUMNS = "id, client_id, text, link, repeats, read_at, last_at, engine_key, clients(name, timezone)";
const ALERTS_CHANGED = "alerts-changed"; // "Mark all read" tells the bell to read again
const LATEST = 5;
const POLL_MS = 60_000; // the engine ticks once a minute

/** One alert: its words (a link to the page it is about), how many times it came, the client and when. */
export function AlertLine({ alert }: { alert: AlertRow }) {
  // the hour's summary line (notification_add: past 50 alerts an hour) counts the alerts it stands for
  const count = alert.engine_key?.startsWith("more:") ? ` ${alert.repeats} not listed.` : alert.repeats > 1 ? ` (${alert.repeats} times)` : "";
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="break-words">
        {alert.link ? (
          <Link href={alert.link} className="font-medium underline-offset-4 hover:underline">
            {alert.text}
          </Link>
        ) : (
          <span className="font-medium">{alert.text}</span>
        )}
        {count}
      </span>
      <span className="meta break-words">
        {alert.read_at === null && <span className="font-medium text-foreground">New · </span>}
        {alert.clients?.name ?? "A client"} · {formatDateTime(alert.last_at, alert.clients?.timezone ?? "UTC")}
      </span>
    </div>
  );
}

// `container`: where the list opens (inside the phone menu sheet, Task 96 review I1). `onUnread`: told each count read (the phone's menu
// button shows a dot while the bell sits in its closed sheet).
export function NotificationBell({ container, onUnread }: { container?: React.RefObject<HTMLElement | null>; onUnread?: (count: number) => void } = {}) {
  const [unread, setUnread] = useState<number | null>(null);
  const [latest, setLatest] = useState<AlertRow[]>([]);
  const [failed, setFailed] = useState(false);
  // what the live region says: a change of the count after the first read, never the count on every page load
  const [announce, setAnnounce] = useState("");
  const known = useRef<number | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    const create = await loadBrowserSupabase();
    if (!create) return setFailed(true);
    const supabase = create();
    const [count, list] = await Promise.all([
      supabase.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null),
      supabase.from("notifications").select(ALERT_COLUMNS).order("last_at", { ascending: false }).order("id", { ascending: false }).limit(LATEST),
    ]);
    if (count.error || list.error) {
      console.error("could not load the alerts", { code: (count.error ?? list.error)?.code }); // the code only: never the message
      return setFailed(true);
    }
    const n = count.count ?? 0;
    if (known.current !== null && known.current !== n) setAnnounce(n === 0 ? "No unread alerts." : `${n} unread ${n === 1 ? "alert" : "alerts"}.`);
    known.current = n;
    setFailed(false);
    setUnread(n);
    onUnread?.(n);
    setLatest(list.data as AlertRow[]);
  }, [onUnread]);

  useEffect(() => {
    const read = () => void load();
    read();
    const timer = setInterval(() => document.visibilityState === "visible" && read(), POLL_MS);
    window.addEventListener(ALERTS_CHANGED, read);
    return () => {
      clearInterval(timer);
      window.removeEventListener(ALERTS_CHANGED, read);
    };
  }, [load]);

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) void load();
        }}
      >
        <PopoverTrigger
          aria-label={unread ? `Alerts, ${unread} unread` : "Alerts"}
          className="relative flex size-10 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-accent aria-expanded:bg-accent"
        >
          <Bell aria-hidden="true" className="size-5" />
          {!!unread && (
            <span aria-hidden="true" className="absolute top-1 right-1 min-w-4 rounded-full bg-primary px-1 text-center text-[0.7rem] leading-4 font-medium text-primary-foreground">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </PopoverTrigger>
        <PopoverContent
          container={container}
          align="end"
          aria-label="Alerts"
          className="w-80 max-w-[min(calc(100vw-2rem),var(--available-width))] gap-3 p-3"
          // a link inside goes to another page: the list closes, as a click outside it would
          onClick={(event) => (event.target as HTMLElement).closest("a") && setOpen(false)}
        >
          <p className="font-medium">Alerts</p>
          {failed ? (
            <p className="meta">Could not load the alerts. Try again in a moment.</p>
          ) : latest.length === 0 ? (
            <p className="meta">No alerts yet. A workflow&apos;s &quot;Notify the team&quot; step can send them here.</p>
          ) : (
            <ul aria-label="Latest alerts" className="flex flex-col gap-3">
              {latest.map((alert) => (
                <li key={alert.id}>
                  <AlertLine alert={alert} />
                </li>
              ))}
            </ul>
          )}
          <Link href="/alerts" className="text-sm font-medium underline underline-offset-4">
            See all alerts
          </Link>
        </PopoverContent>
      </Popover>
      {/* a live region with no status role: a page's own status message stays the only one */}
      <span aria-live="polite" className="sr-only">
        {announce}
      </span>
    </>
  );
}

/** "Mark all read": one click; the bell reads again at once. The button stays where it is, dimmed (aria-disabled, never disabled) while
 *  it is sent and when nothing is unread, so the focus is never lost (review M2, WCAG 2.4.3). */
export function MarkAllRead({ unread }: { unread: number }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [done, setDone] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || unread === 0) return;
    setDone(null);
    if (!(await submit(() => markAllAlertsRead()))) return;
    setDone("All alerts are marked read.");
    window.dispatchEvent(new Event(ALERTS_CHANGED));
    router.refresh();
  }

  return (
    <form method="post" onSubmit={onSubmit} noValidate className="flex flex-wrap items-center gap-3">
      <Button type="submit" variant="secondary" aria-disabled={busy || unread === 0} className="aria-disabled:opacity-50">
        Mark all read
      </Button>
      <p role="status" className="text-sm">
        {done}
      </p>
      <FormError id="alerts-error" message={error} />
    </form>
  );
}
