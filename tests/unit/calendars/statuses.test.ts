import { describe, expect, it } from "vitest";
import {
  filterChoices,
  LIST_WORDS,
  markWords,
  MAX_STATUSES,
  parseStatusValue,
  readStatuses,
  removedWords,
  SETTABLE,
  STATUS_WORDS_SETTINGS,
  type StatusRow,
  statusChoices,
  statusName,
  statusValue,
  SUGGESTED,
  SYSTEM_NAMES,
} from "@/lib/calendars/statuses";
import { CALENDAR_COLORS } from "@/lib/calendars/words";
import { claimProblems } from "@/lib/funding/claims";

// Task R5d-4 (D23): a client's own appointment statuses and its names for the main ones.
const row = (r: Partial<StatusRow> & Pick<StatusRow, "id" | "status" | "key" | "name">): StatusRow => ({ custom: true, color: "amber", sort: 0, archived_at: null, ...r });
const rows: StatusRow[] = [
  row({ id: 3, status: "completed", key: "pending_quote", name: "Pending quote", color: "violet", sort: 2 }),
  row({ id: 1, status: "confirmed", key: "on_the_way", name: "On the way", sort: 0 }),
  row({ id: 2, status: "confirmed", key: "arrived", name: "Arrived", color: "teal", sort: 1 }),
  row({ id: 4, status: "booked", key: "tentative", name: "Tentative", color: "slate", sort: 0, archived_at: "2026-11-01T00:00:00Z" }),
  row({ id: 9, status: "completed", key: "completed", name: "Job done", custom: false, color: null }),
];

describe("appointment statuses", () => {
  it("reads the client's names for the main statuses and its own statuses in order, archived last", () => {
    const s = readStatuses(rows);
    expect(s.names).toEqual({ ...SYSTEM_NAMES, completed: "Job done" });
    expect(s.custom.map((c) => `${c.key}:${c.under}:${c.archived}`)).toEqual(["on_the_way:confirmed:false", "arrived:confirmed:false", "pending_quote:completed:false", "tentative:booked:true"]);
  });

  it("names an appointment's status: its own status, else the client's name for the main one", () => {
    const s = readStatuses(rows);
    expect(statusName(s, "confirmed", 1)).toBe("On the way");
    expect(statusName(s, "booked", 4)).toBe("Tentative"); // an archived one stays on its appointments
    expect(statusName(s, "completed", null)).toBe("Job done");
    expect(statusName(s, "no_show", null)).toBe("No-show");
    expect(statusName(s, "confirmed", 77)).toBe("Confirmed"); // one it cannot read reads as its main status
  });

  it("a select's value is the main status, or status:id for one of the client's own, and nothing else parses", () => {
    expect(statusValue("confirmed")).toBe("confirmed");
    expect(statusValue("confirmed", 12)).toBe("confirmed:12");
    expect(parseStatusValue("confirmed:12")).toEqual({ status: "confirmed", customId: 12 });
    expect(parseStatusValue("no_show")).toEqual({ status: "no_show", customId: null });
    for (const bad of ["cancelled", "cancelled:3", "confirmed:0", "confirmed:-1", "confirmed:1:2", "confirmed:x", "", "pending"]) expect(parseStatusValue(bad), bad).toBeNull();
  });

  it("offers each main status with the client's own under it, archived ones left out; nothing sits under cancelled [A]", () => {
    const groups = statusChoices(readStatuses(rows));
    expect(groups.map((g) => g.label)).toEqual(["Booked", "Confirmed", "Job done", "No-show"]);
    expect(groups[1]!.options).toEqual([
      { value: "confirmed", label: "Confirmed" },
      { value: "confirmed:1", label: "On the way" },
      { value: "confirmed:2", label: "Arrived" },
    ]);
    expect(groups[0]!.options.map((o) => o.value)).toEqual(["booked"]);
    expect(SETTABLE).not.toContain("cancelled");
  });

  it("the List filters by a main status or one of the client's own by its key, an archived one marked", () => {
    expect(filterChoices(readStatuses(rows)).map((o) => `${o.value}=${o.label}`)).toEqual([
      "booked=Booked", "tentative=Booked: Tentative (archived)", "confirmed=Confirmed", "on_the_way=Confirmed: On the way", "arrived=Confirmed: Arrived",
      "completed=Job done", "pending_quote=Job done: Pending quote", "no_show=No-show", "cancelled=Cancelled",
    ]);
  });

  it("colors are the calendar swatches; the common ones sit where the brief says ([A] 20 at most)", () => {
    expect(CALENDAR_COLORS.map((c) => c.key)).toEqual(["blue", "violet", "green", "amber", "rose", "teal", "slate"]);
    expect(readStatuses([row({ id: 5, status: "booked", key: "x", name: "X", color: "pink" })]).custom[0]!.color).toBe("slate");
    expect(SUGGESTED.map((s) => `${s.name}>${s.under}`)).toEqual(["On the way>confirmed", "Arrived>confirmed", "Pending quote>completed"]);
    expect(MAX_STATUSES).toBe(20);
  });

  // fix round 1 (m4): the contact and deal pages' Mark buttons and their notice
  it("Mark buttons say the main status as the client names it", () => {
    const s = readStatuses(rows); // Completed reads as Job done
    expect(markWords(s.names, "completed")).toBe("Mark job done");
    expect(markWords(s.names, "no_show")).toBe("Mark no-show");
  });

  // fix round 1 (m7): a saved list's status the client no longer has (deleted since) reads as that, never as "All statuses"
  it("a status key the client no longer has is shown as such", () => {
    const s = readStatuses(rows);
    expect(filterChoices(s, "gone_key").at(-1)).toEqual({ value: "gone_key", label: "A status you no longer have" });
    expect(filterChoices(s, "on_the_way")).toEqual(filterChoices(s));
    expect(filterChoices(s, "cancelled")).toEqual(filterChoices(s));
    expect(filterChoices(s, "")).toEqual(filterChoices(s));
  });

  it("every word passes claimProblems and names no tool", () => {
    const all = [...Object.values(STATUS_WORDS_SETTINGS), ...Object.values(LIST_WORDS), removedWords("On the way", "archived"), removedWords("On the way", "deleted"), ...Object.values(SYSTEM_NAMES)];
    for (const text of all) {
      expect(claimProblems(text), text).toEqual([]);
      expect(text, text).not.toMatch(/\bAI\b|GoHighLevel|Stripe|Twilio|Google/);
    }
    expect(removedWords("On the way", "archived")).toBe("On the way is archived. The appointments that have it keep it; it is no longer offered.");
  });
});
