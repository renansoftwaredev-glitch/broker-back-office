// Time given back (engine Task 91, EN224): an [A] ESTIMATE, never a measurement. Each thing the CRM did on its own is counted at the
// minutes a person would take to do it by hand. These minutes are our assumptions, written here once so they can be changed in one place;
// the Results page shows them under "How we count" and the email says it is an estimate. No outside benchmark is claimed.
// Only actions no person did are counted: a missed-call reply and an approved message are already inside the one-to-one sends (counted
// once), and a review reply a person wrote is not counted (review_replies_auto is the workflow's own). Only one-to-one (transactional)
// sends are timed (EN227 c): nobody writes a newsletter or an offer to 3,000 people one by one, so marketing sends are not.

export type DoneCounts = { messages_one_to_one: number; review_replies_auto: number; appointments: number };

export const MINUTES = [
  {
    key: "messages_one_to_one",
    label: "One-to-one texts and emails sent by workflows",
    minutes: 2,
    why: "[A] Looking up the customer, writing one reply, reminder or confirmation and sending it by hand.",
  },
  {
    key: "review_replies_auto",
    label: "Review replies posted by a workflow",
    minutes: 5,
    why: "[A] Reading a Google review, writing a reply and posting it on Google by hand.",
  },
  {
    key: "appointments",
    label: "Appointments booked online",
    minutes: 3,
    why: "[A] Agreeing a time with the customer by phone or text and entering it in the calendar.",
  },
] as const satisfies readonly { key: keyof DoneCounts; label: string; minutes: number; why: string }[];

/** Each counted action, its count, its minutes each and its total minutes; and the sum. */
export function timeGivenBack(done: DoneCounts) {
  const rows = MINUTES.map((m) => ({ key: m.key, label: m.label, count: done[m.key], minutes: m.minutes, total: done[m.key] * m.minutes }));
  return { rows, minutes: rows.reduce((sum, r) => sum + r.total, 0) };
}

/** "7 h 49 min", "2 h", "45 min". */
export function timeWords(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
