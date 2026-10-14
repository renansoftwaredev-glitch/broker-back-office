// What every server action returns: data on success, a plain message on failure.
// fieldErrors maps an input path ("name", "location.phone") to a message for that field.
export type ActionResult<T> =
  | { ok: true; data: T }
  // emailInstead: a refused text whose email may go now (Task 38); the form offers "Send it by email" in one click
  | { ok: false; error: string; fieldErrors?: Record<string, string>; emailInstead?: boolean };

type Failure = Extract<ActionResult<never>, { ok: false }>;

// Thrown to end an action with a failure result; `attempt` (common.ts) turns it back into the return value. Kept here, with no imports,
// so a client-safe module (src/lib/funding/templates.ts) can throw one too.
export class ActionError extends Error {
  constructor(readonly result: Failure) {
    super(result.error);
  }
}

export const fail = (error: string) => new ActionError({ ok: false, error });
