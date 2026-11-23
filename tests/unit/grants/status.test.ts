import { describe, expect, it } from "vitest";
import { DEADLINE_ZONES, isDeadlineZone, zonedParts } from "@/lib/grants/time";
import {
  closedOn, deadlineWords, effectiveDeadline, grantStatus, NO_REASON_RECORDED, preparationWords, readiness, STATUS_WORDS, triggerWords, unknownTimeWindow, unsettledWords,
  zonedInstant,
  type StatusInput,
} from "@/lib/grants/status";

const now = new Date("2026-11-13T12:00:00Z");
const iso = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
const NO_DATE = { close_date: null, close_at: null, close_tz: null, close_time_basis: "unknown" } as const;
const posted = (over: Partial<StatusInput> | null = {}): StatusInput => ({
  record_type: "opportunity", source_key: "grants_gov", source_status: "posted", data_origin: "live",
  close_date: "2026-12-01", close_at: zonedInstant("2026-12-01", "17:00", "America/New_York").toISOString(), close_tz: "America/New_York",
  close_time_basis: "stated", rolling: false, archive_date: null, last_verified_at: iso(1), review_state: null, recheck_due: null,
  ...(over === null ? NO_DATE : over),
});
const program = (): StatusInput => posted({ record_type: "program", source_key: "sam_listings", source_status: "active", ...NO_DATE });
const staff = (over: Partial<StatusInput> = {}): StatusInput => posted({ source_key: "staff", source_status: "open", last_verified_at: null, review_state: "approved", recheck_due: new Date(now.getTime() + 86_400_000).toISOString(), ...over });
const d = (date: string | null) => date
  ? { close_date: date, close_at: zonedInstant(date, "23:59", "America/New_York").toISOString(), close_time_basis: "stated" as const }
  : { close_date: null, close_at: null, close_time_basis: "unknown" as const };
// Status at `when`, the record having been verified an hour before it.
const at = (r: StatusInput, when: string) => grantStatus({ ...r, last_verified_at: new Date(new Date(when).getTime() - 3_600_000).toISOString() }, new Date(when));
const unknown = { close_date: "2026-11-20", close_at: null, close_tz: null, close_time_basis: "unknown" } as const;

describe("grantStatus: spec section 6 rows", () => {
  it("Open: posted with close_at ahead", () => expect(grantStatus(posted(), now)).toMatchObject({ shown: "open", underlying: "open", reason: null, verification: "verified" }));
  it("Open: staff open with an approved review", () => expect(grantStatus(staff(), now).shown).toBe("open"));
  it("Open: unknown time before the close date begins in Guam", () => expect(at(posted(unknown), "2026-11-19T13:59:00Z").shown).toBe("open"));
  it("Open: a rolling deadline with no close date", () => expect(grantStatus(posted({ ...NO_DATE, rolling: true }), now).shown).toBe("open"));
  it("Upcoming: forecasted, and staff upcoming", () => {
    expect(grantStatus(posted({ source_status: "forecasted" }), now).shown).toBe("upcoming");
    expect(grantStatus(staff({ source_status: "upcoming" }), now).shown).toBe("upcoming");
  });
  it("Closed: source closed", () => expect(grantStatus(posted({ source_status: "closed" }), now).shown).toBe("closed"));
  it("Closed: close_at passed, stated and source_default", () => {
    expect(grantStatus(posted({ close_at: iso(1) }), now).shown).toBe("closed");
    expect(grantStatus(posted({ close_at: iso(1), close_time_basis: "source_default" }), now).shown).toBe("closed");
  });
  it("Closed: unknown time, only after the last US zone ends the date", () => {
    expect(at(posted(unknown), "2026-11-21T11:00:01Z").shown).toBe("closed");
  });
  it("Unverified, closes today, time unknown", () => {
    expect(at(posted(unknown), "2026-11-19T14:00:01Z")).toMatchObject({ shown: "unverified", underlying: "open", verification: "closes_today_time_unknown" });
  });
  it("Historical: archived, or archive date passed", () => {
    expect(grantStatus(posted({ source_status: "archived" }), now).shown).toBe("historical");
    expect(grantStatus(posted({ archive_date: "2026-11-01" }), now).shown).toBe("historical");
  });
  it("Program only: a SAM listing never says open", () => expect(grantStatus(program(), now).shown).toBe("program_only"));
  it("Unverified: API data last verified more than 72 hours ago, underlying kept", () => {
    expect(grantStatus(posted({ last_verified_at: iso(73) }), now)).toMatchObject({ shown: "unverified", underlying: "open", verification: "stale" });
    expect(grantStatus(posted({ last_verified_at: iso(71) }), now).shown).toBe("open");
  });
  it("Unverified: staff record pending, rejected, or past its re-check", () => {
    for (const review_state of ["pending", "rejected", null] as const) expect(grantStatus(staff({ review_state }), now)).toMatchObject({ shown: "unverified", underlying: "open", verification: "unreviewed" });
    expect(grantStatus(staff({ recheck_due: iso(1) }), now)).toMatchObject({ shown: "unverified", verification: "unreviewed" });
    // Task 22: why, in the Finder's words (spec §9.7, "Unverified: awaiting review")
    expect([grantStatus(staff({ review_state: "pending" }), now).reason, grantStatus(staff({ review_state: "rejected" }), now).reason, grantStatus(staff({ recheck_due: iso(1) }), now).reason])
      .toEqual(["awaiting review", "rejected in review", "re-check is due"]);
  });
  it("Unverified with a reason when posted with no close date and not rolling", () => expect(grantStatus(posted(null), now)).toMatchObject({ shown: "unverified", underlying: "open", verification: "no_close_date", reason: "no close date stated" }));
});

describe("grantStatus: rules", () => {
  it("closes at the stated time and zone, not at midnight", () => {
    const r = posted({ close_date: "2026-11-20", close_at: zonedInstant("2026-11-20", "17:00", "America/New_York").toISOString(), close_tz: "America/New_York", close_time_basis: "stated" });
    expect(at(r, "2026-11-20T21:59:00Z").shown).toBe("open");
    expect(at(r, "2026-11-20T22:00:01Z").shown).toBe("closed");
  });
  it("an unknown time is never Open on the close day and Closed only after the last US zone ends it", () => {
    const r = posted(unknown);
    expect(at(r, "2026-11-19T13:59:00Z").shown).toBe("open");
    expect(at(r, "2026-11-19T14:00:01Z")).toMatchObject({ shown: "unverified", verification: "closes_today_time_unknown" });
    expect(at(r, "2026-11-21T10:59:00Z").shown).toBe("unverified");
    expect(at(r, "2026-11-21T11:00:01Z").shown).toBe("closed");
  });
  it("is DST-correct", () => expect(zonedInstant("2026-03-08", "17:00", "America/New_York").toISOString()).toBe("2026-03-08T21:00:00.000Z"));
  it("the unknown-time window runs Guam midnight to Pago Pago end of day", () => {
    const w = unknownTimeWindow("2026-11-20");
    expect(w.start.toISOString()).toBe("2026-11-19T14:00:00.000Z");
    expect(w.end.toISOString()).toBe("2026-11-21T10:59:59.999Z");
  });
  it("simulated and fixture records always show test data", () => {
    expect(grantStatus(posted({ data_origin: "simulated" }), now)).toMatchObject({ shown: "test_data", verification: "test_data" });
    expect(grantStatus(posted({ data_origin: "fixture", last_verified_at: null }), now).shown).toBe("test_data");
    expect(grantStatus({ ...program(), data_origin: "fixture" }, now).shown).toBe("test_data");
  });
  it("the reviewed deadline wins as stated", () => {
    const r = posted({ close_date: "2026-11-30", close_at: zonedInstant("2026-11-30", "17:00", "America/New_York").toISOString(), reviewed_deadline: { at: iso(1), tz: "America/Chicago" } });
    expect(grantStatus(r, now).shown).toBe("closed");
  });
  it("archived beats a future close date", () => expect(grantStatus(posted({ archive_date: "2026-11-13" }), now).shown).toBe("historical"));
  it("a passed deadline stays Closed even when stale", () => expect(grantStatus(posted({ close_at: iso(1), last_verified_at: iso(100) }), now)).toMatchObject({ shown: "closed", verification: "stale" }));
});

describe("deadlineWords", () => {
  // P1 (foundation check): the unknown-time line names who gave the date, as the other branches do
  it("says when the time is not stated, and who gave the date", () => expect(deadlineWords({ close_date: "2026-11-20", close_at: null, close_tz: null, close_time_basis: "unknown" }, "Grants.gov")).toBe("Closes Nov 20, 2026 (date given by Grants.gov); time not stated"));
  // P1, P2 and F4: test data never names a real source or a funder, on any branch
  it("words test data as test data on every branch", () => {
    const at = zonedInstant("2026-11-20", "17:00", "America/New_York").toISOString();
    expect(deadlineWords({ close_date: "2026-11-20", close_at: null, close_tz: null, close_time_basis: "unknown" }, null)).toBe("Closes Nov 20, 2026 (date in the test data); time not stated");
    expect(deadlineWords({ close_date: "2026-11-20", close_at: at, close_tz: "America/New_York", close_time_basis: "stated" }, null)).toBe("Closes Nov 20, 2026, 5:00 PM ET (stated in the test data)");
    expect(deadlineWords({ ...NO_DATE, reviewed_deadline: { at, tz: "America/New_York" } }, null)).toBe("Closes Nov 20, 2026, 5:00 PM ET (stated in the test data)");
    expect(deadlineWords({ close_date: "2026-11-20", close_at: at, close_tz: "America/New_York", close_time_basis: "source_default" }, null)).toBe("Closes Nov 20, 2026, 5:00 PM ET (the test data's default, cited)");
  });
  it("words a stated time", () => expect(deadlineWords({ close_date: "2026-11-20", close_at: zonedInstant("2026-11-20", "17:00", "America/New_York").toISOString(), close_tz: "America/New_York", close_time_basis: "stated" }, "Grants.gov")).toBe("Closes Nov 20, 2026, 5:00 PM ET (stated by the funder)"));
  it("words a cited source default", () => expect(deadlineWords({ close_date: "2026-11-20", close_at: zonedInstant("2026-11-20", "23:59", "America/New_York").toISOString(), close_tz: "America/New_York", close_time_basis: "source_default" }, "Grants.gov")).toBe("Closes Nov 20, 2026, 11:59 PM ET (Grants.gov default, cited)"));
  it("says so when there is no close date", () => expect(deadlineWords({ close_date: null, close_at: null, close_tz: null, close_time_basis: "unknown" }, "Grants.gov")).toBe("No close date stated"));
});

describe("readiness", () => {
  it("is a warning only", () => {
    expect(readiness(d("2026-12-01"), 21, new Date("2026-11-13T12:00:00Z"))).toEqual({ level: "tight", daysLeft: 18 });
    expect(readiness(d("2026-11-20"), 21, new Date("2026-11-13T12:00:00Z")).level).toBe("not_enough_time");
    expect(readiness(d("2026-12-20"), 21, new Date("2026-11-13T12:00:00Z")).level).toBe("on_track");
    expect(readiness(d(null), 21, new Date()).level).toBeNull();
  });
  it("counts to the start of the unknown-time window", () => expect(readiness({ close_date: "2026-12-01", close_at: null, close_time_basis: "unknown" }, 21, now).daysLeft).toBe(17));
  it("a passed deadline has no level", () => expect(readiness(d("2026-11-01"), 21, now).level).toBeNull());
});

// FR-3 (L13, L41): the days left name the deadline they count to, and the days needed keep their unit; the strategy brief names its own
// ("the earliest deadline in the funder's statement"), so two pages never show two bare counts
describe("preparationWords", () => {
  it("names the deadline the days count to", () => {
    expect(preparationWords(947, 21, false)).toBe("947 days left to the close date on the grant's record; this application usually needs 21 days");
    expect(preparationWords(20, 21, true)).toBe("20 days left to the deadline recorded in the rules review; this application usually needs 21 days");
    expect(preparationWords(1, 1, false)).toBe("1 day left to the close date on the grant's record; this application usually needs 1 day");
  });
});

// FR-3 (L11): a NEEDS VERIFICATION check names what is still to settle from its own data, never a guess
describe("unsettledWords", () => {
  const finding = (outcome: string, missing: string | null, action: string | null) => ({ outcome, requirement_text: "Small businesses may apply", missing, action });
  it("names each finding not settled, with what is missing and its next step", () => {
    expect(unsettledWords([finding("met", null, null), finding("unknown", "Number of employees", "Record the number of employees")]))
      .toEqual(["Small businesses may apply: Number of employees is missing. Next: Record the number of employees."]);
    expect(unsettledWords([finding("unknown", null, "Confirm this fact")])).toEqual(["Small businesses may apply: not settled yet. Next: Confirm this fact."]);
  });
  it("a check that recorded no reason and left every finding met says so, and that it runs again", () => {
    expect(unsettledWords([finding("met", null, null)])).toEqual([NO_REASON_RECORDED]);
    expect(unsettledWords([])).toEqual([NO_REASON_RECORDED]);
    expect(NO_REASON_RECORDED).toBe("This check recorded no reason, and every finding below is met. Next: choose Check eligibility again.");
  });
});

describe("fix round 1", () => {
  const closeAt = "2026-11-20T22:00:00.000Z"; // 17:00 ET
  const r17 = () => posted({ close_date: "2026-11-20", close_at: closeAt });
  it("the exact deadline instant is Closed, the millisecond before is Open", () => {
    expect(at(r17(), "2026-11-20T22:00:00.000Z").shown).toBe("closed");
    expect(at(r17(), "2026-11-20T21:59:59.999Z").shown).toBe("open");
  });
  it("an unparseable deadline is never Open", () => {
    expect(grantStatus(posted({ close_at: "garbage" }), now).shown).toBe("closed");
    expect(grantStatus(posted({ reviewed_deadline: { at: "x", tz: "America/New_York" } }), now).shown).toBe("closed");
  });
  it("the unknown-time window: start instant is closes-today, one ms before is Open, end is still unverified, end + 1 ms is Closed", () => {
    expect(at(posted(unknown), "2026-11-19T13:59:59.999Z").shown).toBe("open");
    expect(at(posted(unknown), "2026-11-19T14:00:00.000Z").verification).toBe("closes_today_time_unknown");
    expect(at(posted(unknown), "2026-11-21T10:59:59.999Z").shown).toBe("unverified");
    expect(at(posted(unknown), "2026-11-21T11:00:00.000Z").shown).toBe("closed");
  });
  it("an unrecognised source status is Unverified over a closed underlying", () =>
    expect(grantStatus(posted({ source_key: "state_portal", source_status: "Open" }), now)).toMatchObject({ shown: "unverified", underlying: "closed", reason: "status not recognised" }));
  it("an approved staff record with no re-check date is due a re-check", () =>
    expect(grantStatus(staff({ recheck_due: null }), now)).toMatchObject({ shown: "unverified", verification: "unreviewed" }));
  it("an unparseable last_verified_at is stale", () => expect(grantStatus(posted({ last_verified_at: "x" }), now)).toMatchObject({ shown: "unverified", verification: "stale" }));
  it("deadlineWords and readiness follow the reviewed deadline like grantStatus", () => {
    const row = { ...d("2026-11-30"), close_tz: "America/New_York", reviewed_deadline: { at: zonedInstant("2026-11-20", "17:00", "America/Chicago").toISOString(), tz: "America/Chicago" } };
    expect(deadlineWords(row, "Grants.gov")).toBe("Closes Nov 20, 2026, 5:00 PM CT (stated by the funder)");
    expect(readiness(row, 21, now).daysLeft).toBe(7);
    expect(effectiveDeadline(row)).toMatchObject({ tz: "America/Chicago", basis: "stated" });
    expect(effectiveDeadline(d(null))).toBeNull();
  });
  it("says Rolling deadline for a rolling record with no close date", () => expect(deadlineWords({ ...NO_DATE, rolling: true }, "Grants.gov")).toBe("Rolling deadline"));
  it("prints UTC for a UTC zone", () => expect(deadlineWords({ close_date: "2026-11-20", close_at: "2026-11-20T17:00:00.000Z", close_tz: "UTC", close_time_basis: "stated" }, "Grants.gov")).toBe("Closes Nov 20, 2026, 5:00 PM UTC (stated by the funder)"));
  it("zonedInstant across DST: the skipped hour is the change moment, the repeated hour is the first", () => {
    expect(zonedInstant("2026-03-08", "02:30", "America/New_York").toISOString()).toBe("2026-03-08T07:00:00.000Z");
    expect(zonedInstant("2026-11-01", "01:30", "America/New_York").toISOString()).toBe("2026-11-01T05:30:00.000Z");
  });
  it("a stated 17:00 ET deadline on the day clocks go back closes at 17:00 EST", () => {
    const row = posted({ close_date: "2026-11-01", close_at: zonedInstant("2026-11-01", "17:00", "America/New_York").toISOString() });
    expect(at(row, "2026-11-01T21:59:00Z").shown).toBe("open");
    expect(at(row, "2026-11-01T22:00:00Z").shown).toBe("closed");
  });
});

describe("STATUS_WORDS", () => {
  it("has the exact words", () => expect(STATUS_WORDS).toEqual({ open: "Open", upcoming: "Upcoming", closed: "Closed", historical: "Historical", program_only: "Program only", unverified: "Unverified", test_data: "Test data: not a real funding opportunity" }));
});

// Task 22: a saved deadline shows in its form again as the funder stated it, also on the days the clocks change
describe("zonedParts", () => {
  it("reads back the date and time zonedInstant made, in the deadline's zone", () => {
    for (const [date, time, tz] of [["2026-11-01", "01:30", "America/New_York"], ["2027-03-14", "17:00", "America/Chicago"], ["2026-12-31", "23:59", "Pacific/Guam"], ["2026-06-01", "00:00", "UTC"]] as const) {
      expect(zonedParts(zonedInstant(date, time, tz).toISOString(), tz)).toEqual({ date, time });
    }
    expect(DEADLINE_ZONES.every(([tz]) => isDeadlineZone(tz))).toBe(true);
    expect(isDeadlineZone("EST")).toBe(false);
  });
});

describe("closedOn (Task 23a)", () => {
  const closed = (r: StatusInput, when: Date) => closedOn(r, grantStatus(r, when), when);
  it("a passed deadline is closed on its day, in the funder's zone", () => {
    expect(closed(posted(), new Date("2026-12-01T22:00:00Z"))).toEqual({ closed: true, on: "Dec 1, 2026" });
    expect(closed(posted(), now)).toEqual({ closed: false, on: null });
  });
  it("with the time unknown, closed only once the close day ended everywhere; closed at the source without a passed date names no day", () => {
    expect(closed(posted(unknown), new Date("2026-11-21T10:00:00Z"))).toEqual({ closed: false, on: null });
    expect(closed(posted(unknown), new Date("2026-11-21T12:00:00Z"))).toEqual({ closed: true, on: "Nov 20, 2026" });
    expect(closed(posted({ source_status: "closed" }), now)).toEqual({ closed: true, on: null });
    expect(closed(program(), now)).toEqual({ closed: false, on: null });
  });
});

// Phase 3 Task 45 (spec §5.6, §4.9's source map): a California Grants Portal record reads active as posted, forecasted as forecasted and
// closed as closed; nothing else changes (every case above still holds)
describe("California Grants Portal statuses", () => {
  const ca = (over: Partial<StatusInput> = {}): StatusInput => posted({ source_key: "ca_grants_portal", source_status: "active", ...unknown, close_date: "2026-12-18", ...over });
  it("active with a future close date reads Open; forecasted reads Upcoming; closed reads Closed", () => {
    expect(grantStatus(ca(), now)).toMatchObject({ shown: "open", underlying: "open", verification: "verified" });
    expect(grantStatus(ca({ source_status: "forecasted" }), now).shown).toBe("upcoming");
    expect(grantStatus(ca({ source_status: "closed" }), now).shown).toBe("closed");
  });
  it("active reads as posted on every branch: rolling, its close day, a passed date, the 72-hour rule, test data", () => {
    expect(grantStatus(ca({ close_date: null, rolling: true }), now).shown).toBe("open");
    expect(at(ca(), "2026-12-18T12:00:00Z")).toMatchObject({ shown: "unverified", verification: "closes_today_time_unknown" });
    expect(at(ca(), "2026-12-20T12:00:00Z").shown).toBe("closed");
    expect(grantStatus(ca({ last_verified_at: iso(73) }), now)).toMatchObject({ shown: "unverified", verification: "stale" });
    expect(grantStatus(ca({ data_origin: "simulated", last_verified_at: null }), now).shown).toBe("test_data");
  });
  it("a passed deadline closes an active California grant (closedOn, as grant_application_start refuses it)", () => {
    const when = new Date("2026-12-20T12:00:00Z");
    expect(closedOn(ca(), grantStatus(ca(), when), when)).toEqual({ closed: true, on: "Dec 18, 2026" });
    expect(closedOn(ca(), grantStatus(ca(), now), now)).toEqual({ closed: false, on: null });
  });
  it("another source's active status is not read as posted", () => {
    expect(grantStatus(posted({ source_key: "grants_gov", source_status: "active" }), now)).toMatchObject({ shown: "unverified", reason: "status not recognised" });
  });
});

// FR-3 fix round 1 (M-1): a "manual" check saved with no person is the worker's re-check of a first check or an assessment that could not
// finish (grant-applications.ts, build-brief.ts); it never reads as run by a person
describe("triggerWords", () => {
  it("says who or what ran the check, from its trigger and whether a person is recorded", () => {
    expect(triggerWords("manual", "8f1d6c2e-0000-4000-8000-000000000001")).toBe("run by a person");
    expect(triggerWords("manual", null)).toBe("run again automatically after a step could not finish");
    expect(triggerWords("scheduled", null)).toBe("the daily re-check");
    expect(triggerWords("fact_change", null)).toBe("the customer's facts changed");
    expect(triggerWords("something_else", null)).toBe("re-check");
  });
});
