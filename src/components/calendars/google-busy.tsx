import { CircleAlert, Info } from "lucide-react";
import Link from "next/link";
import { GoogleConnect } from "@/components/google-connect";
import { buttonVariants } from "@/components/ui/button";
import { type Busy, clientBusyWords, type ClientWrite, clientWriteWords, PERSON_BUSY_WORDS, personBusy } from "@/lib/calendars/busy";
import { cn } from "cn";

// Task R5b-1: the client's Google busy times on Settings → Calendars and My availability. Google stopped the connection: a "Fix this"
// banner (to the Connections page, where Connect Google again is). Connected before busy times: "Reconnect Google to block busy times"
// with a Reconnect button. Otherwise one line saying where booking times come from (fix round 2, R2: also when the business switched
// busy times off, with the way to Preferences). Only owners and admins get the buttons and links.
export function GoogleBusyNotice({ clientId, busy, admin }: { clientId: number; busy: Busy; admin: boolean }) {
  const words = clientBusyWords(busy, admin);
  if (busy.client === "on" || busy.client === "none" || busy.client === "off")
    return (
      <p className="flex items-start gap-2 text-[0.8125rem] leading-5 text-muted-foreground">
        <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {words}
          {busy.client !== "on" && admin && (
            <>
              {" "}
              <Link
                href={busy.client === "off" ? `/clients/${clientId}/settings/calendars?tab=preferences` : `/clients/${clientId}/settings/connections`}
                className="rounded-sm text-foreground underline underline-offset-4 hover:no-underline"
              >
                {busy.client === "off" ? "Preferences" : "Connections"}
              </Link>
            </>
          )}
        </span>
      </p>
    );
  return (
    <section aria-label="Google busy times" className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/30 bg-warning-soft px-4 py-3.5 text-sm">
      <CircleAlert aria-hidden="true" className="size-4 shrink-0 self-start text-warning max-sm:mt-0.5" />
      <p className="min-w-0 flex-[1_1_16rem] [overflow-wrap:anywhere]">{words}</p>
      {admin &&
        (busy.client === "broken" ? (
          <Link href={`/clients/${clientId}/settings/connections`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "max-sm:w-full")}>
            Fix this
          </Link>
        ) : (
          <GoogleConnect clientId={clientId} again label="Reconnect Google" />
        ))}
    </section>
  );
}

/** "Google busy times: on" (or not connected, or needs reconnect) for one person. */
export function PersonBusyWords({ busy, userId, className }: { busy: Busy; userId: string; className?: string }) {
  return <span className={cn("meta", className)}>{PERSON_BUSY_WORDS[personBusy(busy, userId)]}</span>;
}

/**
 * Task R5b-4: whether bookings are added to Google Calendar, on Settings → Calendars, beside the busy times notice and in its pattern: on, a
 * line naming the account; no Google, a line and the way to Connections; connected without calendar access, a banner with Reconnect
 * Google; Google stopped the connection, a banner with Fix this. When the busy times notice already offers the same way to fix it (the
 * same state), this is the line alone, so the page never shows the same button twice. Owners and admins only (the page is theirs).
 */
export function GoogleWriteNotice({ clientId, state, busy, invite }: { clientId: number; state: ClientWrite; busy: Busy; invite: boolean }) {
  const words = clientWriteWords(state, busy.account, invite);
  const shared = state === busy.client;
  if (state === "on" || shared || state === "none")
    return (
      <p className="flex items-start gap-2 text-[0.8125rem] leading-5 text-muted-foreground">
        <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {words}
          {state === "none" && !shared && (
            <>
              {" "}
              <Link href={`/clients/${clientId}/settings/connections`} className="rounded-sm text-foreground underline underline-offset-4 hover:no-underline">
                Connections
              </Link>
            </>
          )}
        </span>
      </p>
    );
  return (
    <section aria-label="Google Calendar bookings" className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/30 bg-warning-soft px-4 py-3.5 text-sm">
      <CircleAlert aria-hidden="true" className="size-4 shrink-0 self-start text-warning max-sm:mt-0.5" />
      <p className="min-w-0 flex-[1_1_16rem] [overflow-wrap:anywhere]">{words}</p>
      {state === "broken" ? (
        <Link href={`/clients/${clientId}/settings/connections`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "max-sm:w-full")}>
          Fix this
        </Link>
      ) : (
        <GoogleConnect clientId={clientId} again label="Reconnect Google" />
      )}
    </section>
  );
}
