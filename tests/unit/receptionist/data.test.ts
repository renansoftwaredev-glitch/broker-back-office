import { expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => null }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { OUTCOMES } from "@/lib/calls/words";
import { RECEPTIONIST_OUTCOMES } from "@/lib/receptionist/outcomes";

// Task RXa-1 (spec rx-receptionist-spec.md §14, §15.4): the receptionist's outcomes and its codes' words. The same seven outcomes are pinned
// in supabase/tests/receptionist_data.test.sql (receptionist_sessions_outcome_check, and calls_outcome_choice with the staff's six): change
// both or neither.

test("the receptionist's seven outcomes (§14), booked shared with the staff's buttons", () => {
  expect(RECEPTIONIST_OUTCOMES).toEqual(["answered", "booked", "message_taken", "transferred", "emergency", "spam", "hung_up"]);
  expect(RECEPTIONIST_OUTCOMES.filter((o) => OUTCOMES.some((s) => s.key === o))).toEqual(["booked"]);
});

test("the receptionist's codes say the spec's words (§15.4); RC003 is composed with what is missing, so it has no fixed line", () => {
  const rc = Object.fromEntries(Object.entries(CODE_MESSAGES).filter(([code]) => code.startsWith("RC")));
  expect(rc).toEqual({
    RC001: "The receptionist isn't available for this kind of business.",
    RC002: "The receptionist comes with your plan's receptionist add-on.",
    RC004: "Approve the emergency script first.",
    RC005: "This month's receptionist minutes are used up.",
    RC006: "This month's receptionist limit is reached.",
    RC007: "Turn on calls for a number first.",
    RC008: "Pick who gets transferred calls first.",
    RC009: "Answers can't hold prices, links or promises.",
    RC010: "The knowledge base is full. Remove something first.",
    RC011: "Only pages on your own website can be added.",
    RC012: "That field isn't on the receptionist's list.",
    RC013: "That workflow isn't on the receptionist's list.",
    RC014: "Owners and admins only.",
    RC015: "That number is blocked.",
    RC016: "Texts need the caller's yes first.",
    RC017: "Confirm this business is not a health provider first.",
    RC018: "Your plan needs a monthly receptionist minutes limit first.",
    RC019: "Texts need the texting campaign to list phone-call sign-ups first.",
    RC020: "Emergency alerts need texting for your team, and a checked cell for each on-call person, first.",
    // RXb-3 (internal, kept on the session's actions): a field write or workflow start the database refused
    RC021: "The receptionist can't change this caller's record.",
    RC022: "That value can't be saved in this field.",
    RC023: "This call has ended.",
    // RXb-1 (internal, kept on the session's actions): a booking the database refused
    RC024: "That calendar isn't on the receptionist's list.",
    RC025: "A visit with a deposit is booked on the booking page.",
    RC026: "This call already booked a visit.",
    // RXb-2 (internal, kept on the session's actions): a text on a call the database refused
    RC027: "Texts go only to a caller whose number is confirmed.",
    RC028: "There is no link to send for that request.",
    // RXb-2 fix round 1 (EN556 I1, N5)
    RC029: "Texts on a call go only through the phone account the call came in on.",
    RC030: "A visit at the caller's address needs the address first.",
  });
});
