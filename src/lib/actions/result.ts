// What every server action returns: data on success, a plain message on failure.
// fieldErrors maps an input path ("name", "location.phone") to a message for that field.
export type ActionResult<T> =
  | { ok: true; data: T }
  // emailInstead: a refused text whose email may go now (Task 38); the form offers "Send it by email" in one click
  // anyway: a booking outside what the calendar offers (Task R5a-3, EN373): its code (BK014 to BK018); the dialog asks "Book anyway?"
  // duplicate: Add contact found this client's contact with the same email or phone (Task QF-2, C2): its id, for "Open their page"
  // consent: a text refused because the contact's text consent is not recorded (Ruling EN968); the composer offers "They agreed to texts"
  | { ok: false; error: string; fieldErrors?: Record<string, string>; emailInstead?: boolean; anyway?: string; duplicate?: number; consent?: boolean };

type Failure = Extract<ActionResult<never>, { ok: false }>;

// Broker P0 Task 13: a fee agreement asked before the broker published one (the database's FN014 says the same). Here, so the link panel
// (a client component) can say it too.
export const NO_AGREEMENT = "Publish your fee agreement first. Ask support to set it up.";

// Thrown to end an action with a failure result; `attempt` (common.ts) turns it back into the return value. Kept here, with no imports,
// so a client-safe module (src/lib/funding/templates.ts) can throw one too.
export class ActionError extends Error {
  constructor(readonly result: Failure) {
    super(result.error);
  }
}

export const fail = (error: string) => new ActionError({ ok: false, error });
