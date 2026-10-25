"use client";

import { type FormEvent, useState } from "react";
import { FormError, SelectField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { saveCalendarPreferences } from "@/lib/actions/calendars";
import { CALENDAR_WORDS, durationWords } from "@/lib/calendars/words";
import { zoneWords } from "@/lib/time";

// The Preferences tab (Task R5a-2): the zone new schedules start in (none: the business's own), the day weeks start on, and the step a new
// calendar's times start at; Task R5b-1 fix round 2 (R2): whether busy times from Google block booking times; Task R5b-3: the default
// booking page {{business.booking_link}} points to; Task R5b-4 (EN412): whether the person booked is invited to the booking's Google
// event. Owners and admins; the database refuses anyone else (clients' update policy).

export type Preferences = {
  timeZone: string | null; weekStart: 0 | 1; slotIntervalMin: number; googleBusy: boolean; googleInvite: boolean; defaultCalendarId: number | null; savedSite: string | null;
};
const STEPS = [5, 10, 15, 20, 30, 45, 60, 90, 120];

export function CalendarPreferences({ clientId, businessZone, preferences, timeZones, pages }: {
  clientId: number; businessZone: string; preferences: Preferences; timeZones: string[];
  pages: { id: number; name: string; active: boolean }[]; // the calendars with a booking page (personal ones)
}) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (field: string) => String(form.get(field) ?? "");
    setStatus("");
    const saved = await submit(() =>
      saveCalendarPreferences({
        clientId, timeZone: text("pref-zone") || null, weekStart: Number(text("pref-week")) as 0 | 1, slotIntervalMin: Number(text("pref-step")),
        googleBusy: form.get("pref-busy") === "on", googleInvite: form.get("pref-invite") === "on", defaultCalendarId: text("pref-page") ? Number(text("pref-page")) : null,
      }),
    );
    if (saved) setStatus("Saved.");
  }
  const steps = STEPS.includes(preferences.slotIntervalMin) ? STEPS : [...STEPS, preferences.slotIntervalMin].sort((a, b) => a - b);
  return (
    <form ref={formRef} noValidate onSubmit={onSubmit} aria-labelledby="calendar-tab-preferences" className="card flex max-w-2xl flex-col gap-4 p-5 max-md:p-4">
      <p className="meta">{CALENDAR_WORDS.prefsIntro}</p>
      <SelectField label="Time zone for new schedules" id="pref-zone" defaultValue={preferences.timeZone ?? ""} error={fieldErrors.timeZone ?? null}>
        <option value="">{`The business's own: ${zoneWords(businessZone)}`}</option>
        {timeZones.map((zone) => (
          <option key={zone} value={zone}>{zone}</option>
        ))}
      </SelectField>
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Weeks start on" id="pref-week" defaultValue={String(preferences.weekStart)} error={fieldErrors.weekStart ?? null}>
          <option value="0">Sunday</option>
          <option value="1">Monday</option>
        </SelectField>
        <SelectField label="New calendars' times start every" id="pref-step" defaultValue={String(preferences.slotIntervalMin)} error={fieldErrors.slotIntervalMin ?? null}>
          {steps.map((n) => (
            <option key={n} value={n}>{durationWords(n)}</option>
          ))}
        </SelectField>
      </div>
      <SelectField label={CALENDAR_WORDS.defaultPage} id="pref-page" defaultValue={preferences.defaultCalendarId ?? ""} hint={CALENDAR_WORDS.defaultPageHint} error={fieldErrors.defaultCalendarId ?? null}>
        {/* fix round 1 (m5, EN410): a saved link is the default (none picked) until a calendar is picked */}
        <option value="">{preferences.savedSite ? `${CALENDAR_WORDS.defaultSaved} (${preferences.savedSite})` : CALENDAR_WORDS.defaultFirst}</option>
        {pages.map((c) => (
          <option key={c.id} value={c.id}>{c.active ? c.name : `${c.name} (off)`}</option>
        ))}
      </SelectField>
      <div className="flex items-start gap-2">
        <input
          type="checkbox"
          id="pref-busy"
          name="pref-busy"
          defaultChecked={preferences.googleBusy}
          aria-describedby="pref-busy-hint"
          className="mt-0.5 size-4 shrink-0 accent-primary"
        />
        <div className="flex min-w-0 flex-col gap-0.5">
          <label htmlFor="pref-busy" className="text-sm font-medium">Block busy times from Google</label>
          <p id="pref-busy-hint" className="meta">Times that are busy in each person&apos;s Google Calendar are not offered for booking. Off: booking times come from each person&apos;s hours in the app only.</p>
        </div>
      </div>
      <div className="flex items-start gap-2">
        <input
          type="checkbox"
          id="pref-invite"
          name="pref-invite"
          defaultChecked={preferences.googleInvite}
          aria-describedby="pref-invite-hint"
          className="mt-0.5 size-4 shrink-0 accent-primary"
        />
        <div className="flex min-w-0 flex-col gap-0.5">
          <label htmlFor="pref-invite" className="text-sm font-medium">Invite the person booked to the Google event</label>
          <p id="pref-invite-hint" className="meta">Bookings go on the connected Google account&apos;s calendar, with the person&apos;s name in the title. On: the person booked is added as a guest, and Google emails them its invitation and any change.</p>
        </div>
      </div>
      <FormError id="pref-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy}>Save preferences</Button>
        <p role="status" className="meta min-h-5">{status}</p>
      </div>
    </form>
  );
}
