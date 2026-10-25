import type { Metadata } from "next";
import { CancelForm } from "@/components/booking/cancel-form";
import { ChangeClosed, LinkCard, LinkExpired } from "@/components/booking/link-state";
import { changeView } from "@/lib/booking/server";
import { BOOKING_WORDS, changePaths, spanTimes, zoneTitle } from "@/lib/booking/words";
import { dayLong } from "@/lib/calendars/board";
import { localDate } from "@/lib/time";

export const metadata: Metadata = { title: { absolute: "Cancel your booking" }, robots: { index: false, follow: false } };

// /b/cancel/<token> (Task R5b-3, D18): the booking's own cancel link. Opening it changes nothing (a link scanner GETs it); "Cancel my
// booking" posts (booking_change_cancel: "Cancelled by the customer", the reminders end, its person is told). Past the calendar's window,
// or turned off: its message and the business's Call button. Over, cancelled, or a token nobody holds: "This link has expired".
export default async function CancelPage({ params }: PageProps<"/b/cancel/[token]">) {
  const { token } = await params;
  const v = await changeView(token);
  if (!v || v.cancel === "expired") return <LinkExpired business={v?.business} phone={v?.phone} />;
  const when = `${v.title}, ${dayLong(localDate(new Date(v.startsAt), v.timeZone))}, ${spanTimes(v.startsAt, v.endsAt, v.timeZone)} (${zoneTitle(v.timeZone)}), with ${v.business}.`;
  const reschedule = v.reschedule === "open" ? changePaths(token).reschedule : null;
  if (v.cancel === "closed")
    return (
      <ChangeClosed business={v.business} phone={v.phone} message={v.message} when={when}>
        {reschedule && <a href={reschedule} className="rounded px-0.5 text-sm font-medium underline underline-offset-4">{BOOKING_WORDS.pickInstead}</a>}
      </ChangeClosed>
    );
  return (
    <LinkCard>
      <CancelForm token={token} when={when} business={v.business} reschedule={reschedule} />
    </LinkCard>
  );
}
