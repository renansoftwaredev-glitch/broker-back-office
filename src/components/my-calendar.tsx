"use client";

import { CircleAlert, CircleCheck } from "lucide-react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { type FormEvent, useId, useRef, useState, useTransition } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { disconnectMyGoogle, startMyGoogleConnect } from "@/lib/actions/my-calendar";
import { type ClientWrite, MY_CALENDAR_WORDS, type MyGoogle } from "@/lib/calendars/busy";

// Settings → My calendar (Task R5c-3): the signed-in person's own Google on this client. None: what it does, what happens until then, and
// Connect my Google. Connected: the account and Disconnect. Google stopped it: a "Fix this" banner (connecting again) and Disconnect. The
// connect is the person's own (any member); Google's sign-in is the second click. Refusals and the outcome are said in words, in a live region.
// Fix round (EN497 M5): Disconnect asks first, in a modal dialog that says the bookings already in Google stay there and stop updating; once
// done, focus goes to the outcome line (the button it came from is gone, WCAG 2.4.3).
export function MyCalendar({ clientId, mine, client, account, notice }: {
  clientId: number;
  mine: MyGoogle;
  client: ClientWrite;
  account: string | null;
  notice: { kind: "status" | "alert"; text: string } | null;
}) {
  const router = useRouter();
  const errorId = useId();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const outcome = useRef<HTMLDivElement>(null);
  const titleId = useId();

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        const refused = await startMyGoogleConnect({ client_id: clientId });
        if (!refused.ok) setError(refused.error);
      } catch (thrown) {
        unstable_rethrow(thrown); // the redirect to Google's page
        setError("Could not reach the server. Check your connection and try again.");
      }
    });
  }
  function disconnect() {
    setError(null);
    startTransition(async () => {
      const done = await disconnectMyGoogle({ client_id: clientId }).catch(() => ({ ok: false as const, error: "Could not reach the server. Check your connection and try again." }));
      dialog.current?.close();
      if (!done.ok) return setError(done.error);
      setSaid(MY_CALENDAR_WORDS.disconnected);
      router.refresh();
      outcome.current?.focus();
    });
  }

  const connectButton = (label: string) => (
    <form method="post" onSubmit={connect} noValidate>
      <Button type="submit" disabled={pending} aria-describedby={error ? errorId : undefined} className="max-sm:w-full">
        {pending ? MY_CALENDAR_WORDS.connecting : label}
      </Button>
    </form>
  );
  const disconnectButton = (
    <Button type="button" variant="outline" disabled={pending} onClick={() => dialog.current?.showModal()} className="max-sm:w-full">
      {MY_CALENDAR_WORDS.disconnect}
    </Button>
  );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div ref={outcome} tabIndex={-1} role={notice?.kind === "alert" ? "alert" : "status"} className={notice || said ? "rounded-lg border px-4 py-3 text-sm outline-none" : "sr-only"}>
        {said ?? notice?.text}
      </div>
      {mine.state === "broken" ? (
        <section aria-label="Your Google Calendar" className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/30 bg-warning-soft px-4 py-3.5 text-sm">
          <CircleAlert aria-hidden="true" className="size-4 shrink-0 self-start text-warning max-sm:mt-0.5" />
          <p className="min-w-0 flex-[1_1_16rem] [overflow-wrap:anywhere]">{MY_CALENDAR_WORDS.broken}</p>
          <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:flex-col">
            {connectButton(MY_CALENDAR_WORDS.reconnect)}
            {disconnectButton}
          </div>
        </section>
      ) : mine.state === "on" ? (
        <section aria-label="Your Google Calendar" className="flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3.5 text-sm">
          <CircleCheck aria-hidden="true" className="size-4 shrink-0 self-start text-success max-sm:mt-0.5" />
          <p className="min-w-0 flex-[1_1_16rem] [overflow-wrap:anywhere]">{MY_CALENDAR_WORDS.on(mine.account)}</p>
          {disconnectButton}
        </section>
      ) : (
        <section aria-label="Your Google Calendar" className="flex flex-col gap-3 rounded-lg border px-4 py-3.5 text-sm">
          <p className="font-medium">{MY_CALENDAR_WORDS.none}</p>
          <p className="meta [overflow-wrap:anywhere]">{MY_CALENDAR_WORDS.fallback(client, account)}</p>
          <div>{connectButton(MY_CALENDAR_WORDS.connect)}</div>
        </section>
      )}
      <FormError id={errorId} message={error} />
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border bg-popover p-6 text-left text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
      >
        <h3 id={titleId} className="section-title">{MY_CALENDAR_WORDS.confirmTitle}</h3>
        <p className="mt-2 text-sm">{MY_CALENDAR_WORDS.confirmBody}</p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => dialog.current?.close()}>{MY_CALENDAR_WORDS.keep}</Button>
          <Button type="button" variant="destructive" disabled={pending} onClick={disconnect}>
            {pending ? MY_CALENDAR_WORDS.disconnecting : MY_CALENDAR_WORDS.disconnect}
          </Button>
        </div>
      </dialog>
    </div>
  );
}
