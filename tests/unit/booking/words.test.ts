import { afterEach, expect, test, vi } from "vitest";
import { answerLines, bookSchema, confirmRecord, loadStamp, MIN_FILL_MS, parseGroupView, parseView, stampAge, timesOf } from "@/lib/booking/server";
import {
  BOOKING_WORDS, consentText, consentWords, dayName, groupTimes, isMonth, isZone, minutesWords, monthSpan, monthWeeks, placeWords, priceAmount, priceWords, stepMonth,
  videoWords, whenWords,
} from "@/lib/booking/words";
import { claimProblems } from "@/lib/funding/claims";

// Task R5b-2: the public booking page's words and pure helpers, and the server side's parsing: the load stamp (EN368 #2's 3 seconds, signed
// so the browser's clock is never trusted), the questions' answers, the view and the booking's fields.

afterEach(() => vi.unstubAllEnvs());

test("every word the page shows passes claimProblems, and names no tool", () => {
  const words = [
    // Task R5b-3: the policy's words take its hours, the rest the business or a time
    ...Object.values(BOOKING_WORDS).map((w) => (typeof w === "function" ? (w as (a: never) => string)((/Until$/.test(w.name) ? 24 : "Northside Heating & Air") as never) : w)),
    ...[false, true].flatMap((statusOnly) => {
      const c = consentWords("Northside Heating & Air", statusOnly);
      return [consentText(c.reminders), consentText(c.offers), c.note];
    }),
  ];
  for (const w of words) {
    expect(claimProblems(w), w).toEqual([]);
    expect(w, w).not.toMatch(/\b(AI|GoHighLevel|GHL|Trifecta|Twilio|Google)\b/);
  }
});

test("the two boxes: reminders by text, offers by text and email; a status-only client's offers by email alone", () => {
  expect(consentWords("A", false).offers.detail).toBe("From A, by text and email. Reply STOP or unsubscribe at any time.");
  expect(consentWords("A", true).offers).toEqual({ title: "Email me news and updates", detail: "From A, by email. Unsubscribe at any time." });
  expect(consentText(consentWords("A", true).reminders)).toBe(
    "Text me about this appointment\nA confirmation, reminders and any changes to this appointment. Message and data rates may apply. Reply STOP to stop.",
  );
});

test("the service's facts", () => {
  expect([priceWords(null), priceWords(0), priceWords(8900), priceWords(8950)]).toEqual([null, "Free", "$89, nothing to pay now", "$89.50, nothing to pay now"]);
  expect([priceAmount(108900), priceAmount(8950), priceAmount(0), priceAmount(null)]).toEqual(["$1,089", "$89.50", "Free", null]);
  expect([placeWords("customer_address", "x"), placeWords("phone", null), placeWords("video", null), placeWords("in_person", "12 Main St"), placeWords("in_person", null)]).toEqual([
    "At your address", "By phone", "Video call", "12 Main St", "In person",
  ]);
  expect([minutesWords(30), minutesWords(60), minutesWords(90), minutesWords(120)]).toEqual(["30 minutes", "1 hour", "90 minutes", "2 hours"]);
});

test("the month: whole weeks from Sunday, steps across years, its span in the visitor's zone across a clock change", () => {
  const october = monthWeeks("2026-10"); // October 1, 2026 is a Thursday
  expect(october[0]).toEqual([null, null, null, null, "2026-10-01", "2026-10-02", "2026-10-03"]);
  expect(october.at(-1)).toEqual(["2026-10-25", "2026-10-26", "2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30", "2026-10-31"]);
  expect([stepMonth("2026-12", 1), stepMonth("2026-01", -1)]).toEqual(["2027-01", "2025-12"]);
  // Chicago leaves daylight time on November 1, 2026 at 2 AM: midnight that day is still UTC-5, December's is UTC-6
  expect(monthSpan("2026-11", "America/Chicago")).toEqual({ from: "2026-11-01T05:00:00.000Z", to: "2026-12-01T06:00:00.000Z" });
  expect([isMonth("2026-10"), isMonth("2026-13"), isMonth("2026-1"), isMonth(null)]).toEqual([true, false, false, false]);
  expect([isZone("America/Chicago"), isZone("UTC"), isZone("Mars/Base"), isZone("Etc/GMT+5")]).toEqual([true, true, false, false]);
});

test("times grouped in the visitor's zone, and named in words", () => {
  const at = (h: number) => new Date(Date.UTC(2026, 9, 23, h + 5)).toISOString(); // Chicago is UTC-5 in October
  expect(groupTimes([at(18), at(9), at(13)], "America/Chicago")).toEqual([
    { label: "Morning", starts: [at(9)] },
    { label: "Afternoon", starts: [at(13)] },
    { label: "Evening", starts: [at(18)] },
  ]);
  expect(groupTimes([at(9)], "Asia/Tokyo")).toEqual([{ label: "Evening", starts: [at(9)] }]); // 9 AM Chicago is 11 PM in Tokyo
  expect(whenWords(at(11), "America/Chicago")).toBe("Friday, October 23 at 11:00 AM");
  expect(dayName("2026-10-23", { open: true, today: false, selected: true })).toBe("Friday, October 23, selected");
  expect(dayName("2026-10-22", { open: false, today: true, selected: false, reason: "Fully booked" })).toBe("Today, Thursday, October 22, fully booked");
});

test("the load stamp: signed for one calendar, its age read back; tampered, another calendar's or unsigned is not genuine", () => {
  vi.stubEnv("LINK_TOKEN_SECRET", "s".repeat(32));
  const loaded = 1_800_000_000_000;
  const stamp = loadStamp(7, loaded)!;
  expect(stamp).toMatch(/^1800000000000\.[A-Za-z0-9_-]{43}$/);
  expect(stampAge(stamp, 7, loaded + MIN_FILL_MS)).toBe(MIN_FILL_MS);
  expect(stampAge(stamp, 8, loaded + MIN_FILL_MS)).toBeNull();
  expect(stampAge(stamp.replace(/^18/, "17"), 7, loaded)).toBeNull(); // an earlier load time claimed: the tag no longer holds
  expect(stampAge(`${stamp}x`, 7, loaded)).toBeNull();
  vi.stubEnv("LINK_TOKEN_SECRET", "t".repeat(32));
  expect(stampAge(stamp, 7, loaded)).toBeNull();
  vi.stubEnv("LINK_TOKEN_SECRET", "short");
  expect(loadStamp(7)).toBeNull();
});

test("the questions' answers become note lines; a choice outside the options is refused; unknown keys are dropped", () => {
  const qs = [
    { key: "equipment_type", label: "Equipment type", type: "multi-select", options: ["AC", "Furnace"] },
    { key: "fuel", label: "Fuel type", type: "dropdown", options: ["Gas", "Electric"] },
    { key: "sq_ft", label: "Home size (sq ft)", type: "number", options: [] },
  ];
  expect(answerLines(qs, { equipment_type: ["AC", "Furnace"], fuel: "Gas", sq_ft: "1800", other: "x" })).toEqual({
    lines: ["Equipment type: AC, Furnace", "Fuel type: Gas", "Home size (sq ft): 1800"],
    errors: {},
  });
  expect(answerLines(qs, { fuel: "Coal", sq_ft: "big" }).errors).toEqual({ "answers.fuel": "Choose one of the options", "answers.sq_ft": "Enter a number" });
  expect(answerLines(qs, {}).lines).toEqual([]);
});

test("the view is read strictly; the booking needs a name, a mobile number we can reach (stored E.164) and an email", () => {
  expect(parseView(null)).toBeNull();
  expect(parseView({ calendar_id: "1", client_id: 2, business: "A", name: "B" })).toBeNull();
  expect(parseView({ calendar_id: 1, client_id: 2, business: "A", name: "B", questions: [{ key: "k" }, { key: "k", label: "L", type: "text" }] })?.questions).toEqual([
    { key: "k", label: "L", type: "text", options: [] },
  ]);
  const base = { client: "northside", calendar: "diagnostic-visit", startsAt: "2026-10-23T16:00:00Z", timeZone: "America/Chicago", name: "Mara", stamp: "x" };
  const ok = bookSchema.safeParse({ ...base, phone: "(773) 555-0142", email: "mara@example.test" });
  expect(ok.success && ok.data.phone).toBe("+17735550142");
  const bad = bookSchema.safeParse({ ...base, phone: "555", email: "" });
  expect(bad.success ? [] : bad.error.issues.map((i) => i.path.join("."))).toEqual(["phone", "email"]);
  expect(bookSchema.safeParse({ ...base, client: "../x", phone: "(773) 555-0142", email: "m@example.test" }).success).toBe(false);
});

// Task R5c-1: a round robin calendar's free times are its members' union: one start once, whoever is free then (the page never names them)
test("the free times: each start once, in order, and the reasons by day", () => {
  const rows = [
    { day: "2026-11-02", starts_at: "2026-11-02T15:00:00+00:00", member: "b", reason: null },
    { day: "2026-11-02", starts_at: "2026-11-02T14:00:00+00:00", member: "a", reason: null },
    { day: "2026-11-02", starts_at: "2026-11-02T14:00:00+00:00", member: "b", reason: null },
    { day: "2026-11-03", starts_at: null, member: null, reason: "Fully booked" },
  ];
  expect(timesOf(rows)).toEqual({ days: { "2026-11-02": ["2026-11-02T14:00:00.000Z", "2026-11-02T15:00:00.000Z"] }, reasons: { "2026-11-03": "Fully booked" } });
});

// Task R5c-1: a group's page reads its business and the calendars it books; anything else is the same "not available"
test("a group's view: the business, the group and each calendar it books, with a personal calendar's first name", () => {
  expect(parseGroupView(null)).toBeNull();
  expect(parseGroupView({ business: "Northside", name: "Book with us", calendars: [] })).toBeNull();
  expect(
    parseGroupView({
      client_id: 7, business: "Northside", timezone: "America/Chicago", logo_url: null, phone: "+13125550100", name: "Book with us", description: null,
      calendars: [{ slug: "diagnostic-visit", name: "Diagnostic visit", description: null, duration_min: 60, price_cents: 8900, person: null }, { slug: "x", name: "" }, { slug: "install", name: "Install estimate", duration_min: 45, price_cents: null, person: "Dana" }],
    }),
  ).toEqual({
    business: "Northside", phone: "+13125550100", logoUrl: null, name: "Book with us", description: null,
    calendars: [
      { slug: "diagnostic-visit", name: "Diagnostic visit", description: null, durationMin: 60, priceCents: 8900, person: null },
      { slug: "install", name: "Install estimate", description: null, durationMin: 45, priceCents: null, person: "Dana" },
    ],
  });
});

// Task R6d-2 (spec R6d "Booking"; Ruling EN425): a discovery call booked from prospecting is a video meeting, or the prospect calls us
test("a prospecting calendar's confirmation: the video link and \"or call us at\" our number", async () => {
  const { meetingLink, outreachPlace } = await import("@/lib/booking/words");
  expect(placeWords("video", "https://meet.example.test/trifecta", { phone: "+18135550100" })).toBe("Video call: https://meet.example.test/trifecta, or call us at (813) 555-0100");
  expect(placeWords("video", "https://meet.example.test/trifecta", { phone: null })).toBe("Video call: https://meet.example.test/trifecta");
  expect(outreachPlace(null, "+18135550100")).toBe("Video call, or call us at (813) 555-0100");
  // only one https link is a meeting link
  expect([meetingLink("http://meet.example.test/x"), meetingLink("Zoom, see email"), meetingLink(" https://meet.example.test/x "), meetingLink(null)]).toEqual([
    null, null, "https://meet.example.test/x", null,
  ]);
  // any other calendar's place is as before
  expect(placeWords("video", "https://meet.example.test/trifecta")).toBe("Video call");
  // fix round (EN479 M6): a prospecting run's calendar of another kind keeps its own place words, never "Video call"
  expect(placeWords("in_person", "12 Main St, Tampa", { phone: "+18135550100" })).toBe("12 Main St, Tampa");
  expect(placeWords("phone", null, { phone: "+18135550100" })).toBe("By phone");
  expect(claimProblems(outreachPlace("https://meet.example.test/trifecta", "+18135550100"))).toEqual([]);
});

// Task R5c-4 fix round (EN494 M11): what the confirmation link's record says, from each way's outcome
test("the confirmation link's record: both, one way, or the code; a lost text says it may have gone", () => {
  const sent = { ok: true as const };
  const no = (code: string) => ({ ok: false as const, code });
  expect(confirmRecord([["email", sent], ["sms", sent]])).toEqual({ channel: "both", code: null });
  expect(confirmRecord([["email", no("EMAIL_BOUNCED")], ["sms", sent]])).toEqual({ channel: "sms", code: null });
  expect(confirmRecord([["email", no("EMAIL_BOUNCED")], ["sms", no("A2P_NOT_APPROVED")]])).toEqual({ channel: null, code: "EMAIL_BOUNCED" });
  expect(confirmRecord([["email", no("EMAIL_BOUNCED")], ["sms", no("SEND_UNKNOWN")]])).toEqual({ channel: null, code: "SEND_UNKNOWN" });
  expect(confirmRecord([])).toEqual({ channel: null, code: "NO_EMAIL" });
});

// Task R5c-3 (D22, C245): where a video booking happens, for its messages, the booked step and its calendar file
test("videoWords: the Meet link Google made, else the calendar's own link; a prospecting calendar adds our number; nothing with neither", () => {
  const meet = "https://meet.google.com/abc-defg-hij";
  expect(videoWords(meet, null, null)).toBe(`Google Meet: ${meet}`);
  expect(videoWords(meet, "https://zoom.example.test/j/1", null)).toBe(`Google Meet: ${meet}`); // the booking's own link first
  expect(videoWords(null, "https://zoom.example.test/j/1", null)).toBe("Video call: https://zoom.example.test/j/1");
  expect(videoWords(null, "Call in by phone", null)).toBeNull(); // the calendar's words are no link: the line is left out
  expect(videoWords(null, null, null)).toBeNull();
  expect(videoWords(meet, "https://meet.example.test/trifecta", { phone: "+18135550100" })).toBe(`Video call: ${meet}, or call us at (813) 555-0100`);
  expect(videoWords(null, "https://meet.example.test/trifecta", { phone: "+18135550100" })).toBe("Video call: https://meet.example.test/trifecta, or call us at (813) 555-0100");
  expect(videoWords(null, null, { phone: null })).toBe("Video call");
  for (const words of [videoWords(meet, null, null), videoWords(null, "https://zoom.example.test/j/1", null)]) expect(claimProblems(words!)).toEqual([]);
});

// Ruling EN499 (1): one rule for "a calendar's fixed meeting link", the database's and the code's: all whitespace around it trimmed, https in
// any case, and nothing Google's URL parser would refuse (a host of dotted names ending in a letter, no port, no space)
test("EN499: meetingLink and the database share one rule for a fixed meeting link", async () => {
  const { MEETING_LINK, meetingLink } = await import("@/lib/booking/words");
  expect(meetingLink("https://zoom.example.test/j/1\n")).toBe("https://zoom.example.test/j/1");
  expect(meetingLink("\t https://zoom.example.test/j/1 \r\n")).toBe("https://zoom.example.test/j/1");
  expect(meetingLink("HTTPS://Zoom.Example.test/j/1")).toBe("HTTPS://Zoom.Example.test/j/1");
  expect(meetingLink("https://zoom.example.test")).toBe("https://zoom.example.test");
  for (const refused of ["https://1.2.3.999/x", "https://zoom example.test/j", "https://zoom.example.test:99999/j", "https://[::1", "https://", "http://zoom.example.test/j",
    "https://zoom.example.test/j 1", "Join from the link we send", "", null]) {
    expect(meetingLink(refused), String(refused)).toBeNull();
  }
  // whatever the rule takes, the URL parser takes too
  for (const taken of ["https://a.b", "https://zoom.example.test/j/1?pwd=x#y", "HTTPS://A-1.example.test/%zz/\\x"]) {
    expect(meetingLink(taken), taken).toBe(taken);
    expect(URL.canParse(taken), taken).toBe(true);
  }
  // the database's private.meeting_link uses the very same pattern
  const { readFileSync } = await import("node:fs");
  const migration = readFileSync("supabase/migrations/20261030175143_person_google.sql", "utf8");
  expect(migration).toContain(`~* '${MEETING_LINK}'`);
});
