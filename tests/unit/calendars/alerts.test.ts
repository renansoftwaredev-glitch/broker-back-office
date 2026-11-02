import { expect, test } from "vitest";
import { ALERT_KINDS, alertEmail, type AlertFacts, alertText, CODE_STORED, codeText, DEFAULT_ALERTS, MY_ALERTS_WORDS, textsOffWords } from "@/lib/calendars/alerts";
import { claimProblems } from "@/lib/funding/claims";

// Task R5c-4 (C201): the words of a staff alert by email and by text, of the cell's code, and of Settings, My appointment alerts.

const facts: AlertFacts = {
  kind: "booked",
  business: "Northside Heating & Air",
  service: "Diagnostic visit",
  startsAt: "2026-11-04T20:00:00.000Z",
  zone: "America/Chicago",
  calendar: "Ana's visits",
  contactName: "Kim Avery",
  link: "https://app.example.test/clients/7/calendar?view=day&date=2026-11-04&open=12",
  settingsLink: "https://app.example.test/clients/7/settings/my-alerts",
};

test("a text: the business, what happened, the service, the time in the person's zone and the link; never the customer", () => {
  expect(alertText(facts)).toBe(
    "Northside Heating & Air: New booking: Diagnostic visit, Wednesday, November 4 at 2:00 PM (Central Time). Open it: https://app.example.test/clients/7/calendar?view=day&date=2026-11-04&open=12",
  );
  expect(alertText({ ...facts, kind: "moved" })).toContain(": Rescheduled: Diagnostic visit, now Wednesday, November 4 at 2:00 PM (Central Time).");
  for (const kind of ["booked", "again", "moved", "cancelled", "confirmed", "no_show"] as const) {
    const text = alertText({ ...facts, kind });
    expect(text).not.toContain("Kim");
    expect(text).not.toContain("Ana's visits");
    expect(text.length).toBeLessThanOrEqual(320);
  }
});

test("each kind's words", () => {
  const heads = (["booked", "again", "moved", "cancelled", "confirmed", "no_show"] as const).map((kind) => alertEmail({ ...facts, kind }).subject.split(":")[0]);
  expect(heads).toEqual(["New booking", "Booked again", "Rescheduled", "Cancelled", "Confirmed by the customer", "Marked no-show"]);
});

// Task R5d-4 fix round 1 (m4): a no-show in the client's words (its custom status, else its name for No-show); every other kind as before
test("a no-show alert says it as the client does", () => {
  expect(alertText({ ...facts, kind: "no_show", noShow: "Missed" })).toContain("Northside Heating & Air: Marked Missed: Diagnostic visit, ");
  expect(alertEmail({ ...facts, kind: "no_show", noShow: "Missed" }).subject.split(":")[0]).toBe("Marked Missed");
  expect(alertEmail({ ...facts, kind: "no_show", noShow: "Missed" }).body.split("\n")[0]).toBe("Marked Missed at Northside Heating & Air.");
  expect(alertEmail({ ...facts, kind: "no_show" }).subject.split(":")[0]).toBe("Marked no-show");
  expect(alertEmail({ ...facts, kind: "booked", noShow: "Missed" }).subject.split(":")[0]).toBe("New booking");
});

test("an email: the same facts, the calendar and the customer's name (never their phone, email or notes), and the way to change the alerts", () => {
  expect(alertEmail(facts)).toMatchObject({
    subject: "New booking: Diagnostic visit, Wednesday, November 4 at 2:00 PM",
    body: [
      "New booking at Northside Heating & Air.",
      "",
      "What: Diagnostic visit",
      "When: Wednesday, November 4 at 2:00 PM (Central Time)",
      "Calendar: Ana's visits",
      "Customer: Kim Avery",
      "",
      "Open it in the app: https://app.example.test/clients/7/calendar?view=day&date=2026-11-04&open=12",
      "",
      "You get this email because of your appointment alert settings. Change them: https://app.example.test/clients/7/settings/my-alerts",
      "",
    ].join("\n"),
  });
  const bare = alertEmail({ ...facts, kind: "moved", calendar: null, contactName: null }).body;
  expect(bare).toContain("When: now Wednesday, November 4 at 2:00 PM (Central Time)\n\nOpen it");
  expect(bare).not.toContain("Calendar:");
  expect(bare).not.toContain("Customer:");
});

test("the code's text holds the code; its stored copy never does", () => {
  expect(codeText("Northside Heating & Air", "042424")).toBe(
    "Northside Heating & Air: your code to get appointment texts is 042424. It works for 10 minutes. If you did not ask for it, ignore this text.",
  );
  expect(CODE_STORED("Northside Heating & Air")).toBe(codeText("Northside Heating & Air", "[code]"));
  expect(CODE_STORED("A")).not.toMatch(/\d{6}/);
});

test("the kinds and the defaults [A]: email for new bookings and cancellations, no texts", () => {
  expect(ALERT_KINDS.map((k) => k.key)).toEqual(["booked", "cancelled", "moved", "confirmed", "no_show"]);
  expect(DEFAULT_ALERTS).toEqual({ email: ["booked", "cancelled"], sms: [] });
});

test("why a business cannot text the team, in plain words", () => {
  expect(textsOffWords(null)).toBeNull();
  for (const code of ["DEMO", "SMS_NOT_FOR_TEAM", "A2P_NOT_APPROVED", "ANYTHING"]) expect(textsOffWords(code)).toMatch(/\.$/);
  expect(textsOffWords("A2P_NOT_APPROVED")).toBe("Texts to the team start once this business's texting registration is approved. Alerts come by email and in the app until then.");
});

test("every word passes claimProblems and names no tool or AI", () => {
  const words = [
    ...Object.values(MY_ALERTS_WORDS).map((w) => (typeof w === "function" ? (w as (a: string) => string)("0190") : w)),
    ...ALERT_KINDS.map((k) => k.label),
    ...["DEMO", "SMS_NOT_FOR_TEAM", "A2P_NOT_APPROVED", "X"].map((c) => textsOffWords(c)!),
    ...(["booked", "again", "moved", "cancelled", "confirmed", "no_show"] as const).flatMap((kind) => [alertText({ ...facts, kind }), alertEmail({ ...facts, kind }).body]),
    codeText("A", "123456"),
  ];
  for (const w of words) {
    expect(claimProblems(w), w).toEqual([]);
    expect(w, w).not.toMatch(/\b(AI|GoHighLevel|GHL|Trifecta|Twilio|Google|Resend|Gmail)\b/);
  }
});

// Fix round (EN494)
test("M5: the email's stored copy leaves out the customer line, and nothing else", () => {
  const { body, stored } = alertEmail(facts);
  expect(stored).toBe(body.replace("Customer: Kim Avery\n", ""));
  expect(stored).not.toContain("Kim");
  expect(alertEmail({ ...facts, contactName: null }).stored).toBe(alertEmail({ ...facts, contactName: null }).body);
});

test("M10: the intro claims only what the bell does", () => {
  expect(MY_ALERTS_WORDS.intro).toMatch(/^The bell in the app tells you when your appointments change\. /);
  expect(MY_ALERTS_WORDS.intro).not.toContain("every booking change");
});

// Task R5c-3 (D22): a video booking's Meet link is in the email and its stored copy (not the customer's details), never in the text
test("the alert email names the booking's Google Meet link; the text does not", () => {
  const meet = { ...facts, meeting: "https://meet.google.com/abc-defg-hij" };
  const email = alertEmail(meet);
  expect(email.body).toContain("Google Meet: https://meet.google.com/abc-defg-hij");
  expect(email.stored).toContain("Google Meet: https://meet.google.com/abc-defg-hij");
  expect(alertText(meet)).not.toContain("meet.google.com");
  expect(alertEmail(facts).body).not.toContain("Google Meet");
});
