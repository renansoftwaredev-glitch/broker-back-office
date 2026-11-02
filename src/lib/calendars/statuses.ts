// Task R5d-4 (D23): a client's own appointment statuses and its names for the system ones. Each custom status sits under a system status
// (booked, confirmed, completed or no-show), which every rule reads (slots, reminders, deposits, series holds, reports, the engine's events);
// the custom one only changes how the appointment reads and starts its own trigger ("Appointment status changed to <status>"). A renamed
// system status keeps its stored value. Every string passes claimProblems (tests/unit/calendars/statuses.test.ts). Client-safe.
import { CALENDAR_COLORS, type CalendarColor } from "./words";

export const SYSTEM_STATUSES = ["booked", "confirmed", "completed", "no_show", "cancelled"] as const;
export type SystemStatus = (typeof SYSTEM_STATUSES)[number];
/** What a status is set to (a cancel is Cancel, with its reason and refund rules [A]), and what a custom status sits under. */
export const SETTABLE = ["booked", "confirmed", "completed", "no_show"] as const;
export type Settable = (typeof SETTABLE)[number];
export const MAX_STATUSES = 20; // [A] custom statuses not archived, per client (appointment_status_save, BK038)
export const STATUS_NAME_MAX = 40;

/** The system statuses' own names (the database's appointment_status_taken holds the same). */
export const SYSTEM_NAMES: Record<SystemStatus, string> = { booked: "Booked", confirmed: "Confirmed", completed: "Completed", no_show: "No-show", cancelled: "Cancelled" };
/** Examples the Settings tab offers with one click, each under the status it belongs to (GHL-PARITY D23's Better). */
export const SUGGESTED: { name: string; under: Settable; color: CalendarColor }[] = [
  { name: "On the way", under: "confirmed", color: "amber" },
  { name: "Arrived", under: "confirmed", color: "teal" },
  { name: "Pending quote", under: "completed", color: "violet" },
];

/** A row of appointment_statuses as members read it. */
export type StatusRow = { id: number; status: string; custom: boolean; key: string; name: string; color: string | null; sort: number; archived_at: string | null };
export type CustomStatus = { id: number; key: string; under: Settable; name: string; color: CalendarColor; sort: number; archived: boolean };
/** The client's statuses: the name each system status reads as, and its own statuses in their order (archived ones last). */
export type Statuses = { names: Record<SystemStatus, string>; custom: CustomStatus[] };

const isSettable = (s: string): s is Settable => (SETTABLE as readonly string[]).includes(s);
const isColor = (c: string | null): c is CalendarColor => CALENDAR_COLORS.some((x) => x.key === c);

export function readStatuses(rows: StatusRow[]): Statuses {
  const names = { ...SYSTEM_NAMES };
  for (const r of rows) if (!r.custom && Object.hasOwn(names, r.status)) names[r.status as SystemStatus] = r.name;
  const custom = rows
    .filter((r) => r.custom && isSettable(r.status))
    .map((r) => ({ id: r.id, key: r.key, under: r.status as Settable, name: r.name, color: isColor(r.color) ? r.color : "slate", sort: r.sort, archived: r.archived_at !== null }))
    .sort((a, b) => Number(a.archived) - Number(b.archived) || a.sort - b.sort || a.name.localeCompare(b.name));
  return { names, custom };
}

/** How an appointment's status reads: its custom status's name, else the client's name for its system status. */
export function statusName(s: Statuses, status: string, customId: number | null): string {
  const custom = customId === null ? undefined : s.custom.find((c) => c.id === customId);
  return custom?.name ?? s.names[status as SystemStatus] ?? status;
}

/** The custom status an appointment shows (an archived one too: it stays on its appointments). */
export const customOf = (s: Statuses, customId: number | null): CustomStatus | undefined => (customId === null ? undefined : s.custom.find((c) => c.id === customId));

// ---------------------------------------------------------------- a status select's value: "confirmed", or "confirmed:12" for a custom one

export const statusValue = (status: string, customId: number | null = null) => (customId === null ? status : `${status}:${customId}`);
export function parseStatusValue(value: string): { status: Settable; customId: number | null } | null {
  const [status = "", id, ...rest] = value.split(":");
  if (!isSettable(status) || rest.length > 0) return null;
  if (id === undefined) return { status, customId: null };
  return /^[1-9]\d{0,17}$/.test(id) ? { status, customId: Number(id) } : null;
}

/** The choices a status select offers, grouped by system status: each system status, then the custom ones under it (not archived). */
export function statusChoices(s: Statuses): { label: string; options: { value: string; label: string }[] }[] {
  return SETTABLE.map((status) => ({
    label: s.names[status],
    options: [
      { value: status, label: s.names[status] },
      ...s.custom.filter((c) => c.under === status && !c.archived).map((c) => ({ value: statusValue(status, c.id), label: c.name })),
    ],
  }));
}

/** The List view's status filter: a system status (with every custom one under it) or one custom status, by key. Fix round 1 (m7): the
 *  address's `current` key that the client no longer has (a saved list's status deleted since) is offered as such, so the filter never reads
 *  "All statuses" over an empty list. */
export function filterChoices(s: Statuses, current = ""): { value: string; label: string }[] {
  const choices = SYSTEM_STATUSES.flatMap((status) => [
    { value: status, label: s.names[status] },
    ...s.custom.filter((c) => c.under === status).map((c) => ({ value: c.key, label: `${s.names[status]}: ${c.name}${c.archived ? " (archived)" : ""}` })),
  ]);
  return current && !choices.some((c) => c.value === current) ? [...choices, { value: current, label: "A status you no longer have" }] : choices;
}

/** Fix round 1 (m4): the contact and deal pages' Mark buttons, in the client's words ("Mark no-show", "Mark job done"). */
export const markWords = (names: Statuses["names"], status: "no_show" | "completed") => `Mark ${names[status].toLowerCase()}`;

// ---------------------------------------------------------------- words (Settings, Calendars, Statuses)

export const STATUS_WORDS_SETTINGS = {
  intro: "Statuses say where each appointment stands. Add your own, such as On the way or Pending quote. Each one sits under a main status, so reminders, deposits and reports treat it as that status.",
  add: "New status",
  none: "No statuses of your own yet.",
  suggested: "Add a common one",
  under: "Counts as",
  underHint: "Reminders, deposits, reports and workflows treat it as this status. It cannot change later.",
  name: "Name",
  color: "Color",
  main: "Main statuses",
  mainHint: "Rename how a main status reads on your screens. What it does stays the same.",
  rename: "Shown as",
  renameHint: "Leave it empty to use the usual name.",
  archived: "Archived",
  archivedHint: "Still shown on the appointments that have it. Not offered for new ones.",
  full: `You have ${MAX_STATUSES} statuses. Archive one you no longer use to add another.`,
  trigger: "Each status can start a workflow: choose \"Appointment status changes\" as its trigger.",
} as const;

/** What Remove said: deleted, or archived because appointments show it. */
export const removedWords = (name: string, outcome: string) =>
  outcome === "archived" ? `${name} is archived. The appointments that have it keep it; it is no longer offered.` : `Deleted ${name}.`;

// ---------------------------------------------------------------- saved lists (the Calendar's List view)

export const LIST_DAYS_DEFAULT = 30; // [A] a saved list opens on today and this many days when its span is not known
export const LIST_WORDS = {
  saved: "Saved lists",
  save: "Save this list",
  name: "Name of the list",
  nameHint: "Its filters are saved; its dates start on the day you open it and cover as many days as now.",
  none: "No saved lists yet. Filter the list, then save it to open it again in one click.",
} as const;
