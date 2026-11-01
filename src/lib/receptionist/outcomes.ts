// Task RXa-1 (spec rx-receptionist-spec.md §14): the outcomes the receptionist sets on its own calls. The database accepts these seven on a
// session (receptionist_sessions_outcome_check) and, beside the staff's six buttons (OUTCOMES in src/lib/calls/words.ts), on a call
// (calls_outcome_choice): change both or neither (tests/unit/receptionist/data.test.ts, supabase/tests/receptionist_data.test.sql).
export const RECEPTIONIST_OUTCOMES = ["answered", "booked", "message_taken", "transferred", "emergency", "spam", "hung_up"] as const;
export type ReceptionistOutcome = (typeof RECEPTIONIST_OUTCOMES)[number];
