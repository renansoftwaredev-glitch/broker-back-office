import { expect, test } from "vitest";
import { grade, GRADED_OFFERS, gradingDue, type GradingRow, suggestionsOf } from "@/lib/outreach/jobs/grading";
import { PHRASES } from "@/lib/outreach/phrases";

// Task R6e-1 (spec "Weekly grading": steps with at least 100 sends; a side-by-side change a person uses or ignores; the plan's job table:
// grading, weekly). The rule: leave out a phrase whose emails of a step replied less than half as often as the same step's emails without
// it, each side with at least 100 sends and the side without with at least 3 replies [A].

const greet = { phrase: "greet_team", slots: [{ name: "business_name", value: "Harbor Air" }] };
const offer = { phrase: "offer_booking", slots: [] };
const SAMPLE = {
  sample_body: "Hi Harbor Air team,\n\nYour site has no way to book online. We set up online booking that works any hour.\n\nIf it would help, just reply to this email.",
  sample_structure: { subject: { text: "S", facts: [] }, sentences: [greet, { text: "Your site has no way to book online.", facts: ["finding:1"] }, offer, { phrase: "close_reply", slots: [] }] },
};
const row = (over: Partial<GradingRow>): GradingRow =>
  ({ client_id: 1, run_id: 7, step: 1, hook: "no_booking", sends: 300, replies: 9, phrase: "offer_booking", with_sends: 150, with_replies: 1, ...SAMPLE, ...over });

test("weekly: Mondays from 7:15 to 7:29 in New York", () => {
  expect(gradingDue(new Date("2026-11-02T12:15:00Z"))).toBe(true); // Monday 7:15 EST
  expect(gradingDue(new Date("2026-11-02T12:29:00Z"))).toBe(true);
  expect(gradingDue(new Date("2026-11-02T12:30:00Z"))).toBe(false);
  expect(gradingDue(new Date("2026-11-02T12:14:00Z"))).toBe(false);
  expect(gradingDue(new Date("2026-11-03T12:15:00Z"))).toBe(false); // Tuesday
});

test("a phrase replied to less than half as often as the step without it is proposed, side by side", () => {
  const [s, ...rest] = suggestionsOf([row({})]);
  expect(rest).toEqual([]);
  expect(s).toEqual({
    clientId: 1, runId: 7, step: 1, phrase: "offer_booking",
    counts: { sends: 300, replies: 9, with_sends: 150, with_replies: 1, without_sends: 150, without_replies: 8 },
    now: SAMPLE.sample_body,
    suggested: "Hi Harbor Air team,\n\nYour site has no way to book online.\n\nIf it would help, just reply to this email.",
    // EN488 M4: within one hook, said; M2: the phrase as the email said it, slots filled
    words: "To leads whose first email leads with no online booking: email 1 with \"We set up online booking that works any hour.\" got 1 reply in 150 sends (0.7%); " +
      "without it, 8 in 150 (5.3%). Try email 1 without it.",
  });
});

test("a phrase's words are as the email said them, its slots filled (EN488 M2)", () => {
  // Task R6f-2 (C263): intro_local is no longer graded, so an offer with a slot shows it
  const answering = { phrase: "offer_answering", slots: [{ name: "trade", value: "HVAC" }] };
  const [s] = suggestionsOf([row({ phrase: "offer_answering",
    sample_body: "Hi Harbor Air team,\n\nWe did not reach anyone when we called. We help HVAC businesses answer or return every call, including after hours.",
    sample_structure: { subject: { text: "S", facts: [] }, sentences: [greet, { text: "We did not reach anyone when we called.", facts: ["finding:1"] }, answering] } })]);
  expect(s!.words).toContain('with "We help HVAC businesses answer or return every call, including after hours." got');
  expect(s!.words).not.toContain("{");
});

test("the week is graded once: a second read that week reads nothing (EN488 M10)", async () => {
  const calls: string[] = [];
  let taken = false;
  const admin = {
    rpc: async (name: string) => {
      calls.push(name);
      if (name === "outreach_grading_week_take") { const first = !taken; taken = true; return { data: first, error: null }; }
      return { data: [], error: null };
    },
  } as unknown as Parameters<typeof grade>[0];
  expect(await grade(admin, new Date("2026-11-02T12:15:00Z"))).toEqual({ proposed: 0, failed: 0 });
  expect(await grade(admin, new Date("2026-11-02T12:16:00Z"))).toEqual({ proposed: 0, failed: 0, read: false });
  expect(calls).toEqual(["outreach_grading_week_take", "outreach_grading_read", "outreach_grading_week_take"]);
});

test("a read that fails lets go of its week, so the next due minute reads again (EN489 M10)", async () => {
  const calls: { name: string; args?: unknown }[] = [];
  const admin = {
    rpc: async (name: string, args?: unknown) => {
      calls.push({ name, args });
      if (name === "outreach_grading_week_take") return { data: true, error: null };
      if (name === "outreach_grading_read") return { data: null, error: { code: "57014" } };
      return { data: null, error: null };
    },
  } as unknown as Parameters<typeof grade>[0];
  await expect(grade(admin, new Date("2026-11-02T12:15:00Z"))).rejects.toThrow("57014");
  expect(calls.map((c) => c.name)).toEqual(["outreach_grading_week_take", "outreach_grading_read", "outreach_grading_week_release"]);
  expect(calls[2]!.args).toEqual({ p_week: "2026-11-02" });
});

test("only steps and sides with 100 sends, a clear gap, and never a greeting or a closing", () => {
  expect(suggestionsOf([row({ sends: 99, with_sends: 50 })])).toEqual([]); // the step under 100
  expect(suggestionsOf([row({ with_sends: 99 })])).toEqual([]); // with it, under 100
  expect(suggestionsOf([row({ with_sends: 201 })])).toEqual([]); // without it, 99
  expect(suggestionsOf([row({ replies: 3, with_replies: 1 })])).toEqual([]); // 2 replies without: too few
  expect(suggestionsOf([row({ replies: 7, with_replies: 3 })])).toEqual([]); // 2.0% against 2.7%: no clear gap
  expect(suggestionsOf([row({ replies: 9, with_replies: 3 })])).toHaveLength(1); // 2.0% against 4.0%: half
  expect(suggestionsOf([row({ phrase: "greet_team" })])).toEqual([]);
  expect(suggestionsOf([row({ phrase: "close_reply" })])).toEqual([]);
  expect(suggestionsOf([row({ phrase: "not_a_phrase" })])).toEqual([]);
  // the sample does not hold the phrase's words: nothing to show side by side
  expect(suggestionsOf([row({ sample_body: "Hi Harbor Air team,\n\nSomething else." })])).toEqual([]);
});

// Task R6f-2 (carry C263): a phrase a lead could take or not for a reason other than its findings is never graded: the sender's own
// introduction, the area's, and the follow-ups (a colleague's or an earlier send's); each would compare leads who could not take it
test("the sender's and the area's introductions and the follow-ups are never graded", () => {
  const sample = (phrase: string, slots: { name: string; value: string }[], words: string) => ({
    phrase, sample_body: `Hi Harbor Air team,\n\n${words} Your site has no way to book online.`,
    sample_structure: { subject: { text: "S", facts: [] }, sentences: [greet, { phrase, slots }, { text: "Your site has no way to book online.", facts: ["finding:1"] }] },
  });
  const day = { name: "previous_send_day", value: "Oct 20" };
  const topic = { name: "finding_topic", value: "online booking" };
  const cases = [
    sample("intro", [{ name: "sender_first_name", value: "Dana" }, { name: "company_name", value: "Trifecta" }], "I'm Dana at Trifecta."),
    sample("intro_local", [{ name: "trade", value: "HVAC" }, { name: "area", value: "Tampa Bay" }], "We work with HVAC businesses around Tampa Bay."),
    sample("followup", [day, topic], "I wrote on Oct 20 about online booking."),
    sample("followup_colleague", [{ name: "colleague_first_name", value: "Sam" }, day, topic], "My colleague Sam wrote on Oct 20 about online booking."),
  ];
  for (const c of cases) expect(suggestionsOf([row(c)]), c.phrase).toEqual([]);
  // an offer with the same counts is graded (the read counted it only within emails that state a finding it answers)
  expect(suggestionsOf([row({})])).toHaveLength(1);
});

test("the read is told each offer's findings, so an offer is compared only within emails that state one of them (C263)", async () => {
  const calls: { name: string; args?: unknown }[] = [];
  const admin = {
    rpc: async (name: string, args?: unknown) => {
      calls.push({ name, args });
      return { data: name === "outreach_grading_week_take" ? true : [], error: null };
    },
  } as unknown as Parameters<typeof grade>[0];
  await grade(admin, new Date("2026-11-02T12:15:00Z"));
  expect(calls.find((c) => c.name === "outreach_grading_read")!.args).toEqual({
    p_answers: {
      offer_answering: ["call_not_answered", "no_callback", "after_hours_not_answered"],
      offer_booking: ["no_online_booking"],
      offer_messages: ["no_chat_or_text", "no_web_form"],
      offer_reviews: ["reviews_unreplied", "reviews_stale"],
    },
  });
  expect(GRADED_OFFERS).toEqual(Object.fromEntries(Object.entries(PHRASES).filter(([, p]) => p.answers).map(([id, p]) => [id, [...p.answers!]])));
});
