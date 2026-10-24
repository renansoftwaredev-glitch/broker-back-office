import type { AuthError } from "@supabase/supabase-js";

// A request to the Auth server that got no answer (a dropped connection) or a 5xx: not a sign-out (C172), so a page keeps the person and
// says so instead of sending them to /login. The class's name, as supabase-js's isAuthRetryableFetchError checks it, so the vault's step-up
// (which loads the Supabase client only on submit) needs no import of the library for it.
export function noAnswer(error: unknown) {
  return error instanceof Error && error.name === "AuthRetryableFetchError";
}

// Plain-language text for a failed TOTP check (shared by the code and enrollment pages).
export function codeErrorMessage(error: AuthError) {
  return error.code === "mfa_verification_failed"
    ? "That code is wrong or has expired. Check the code in your app and try again."
    : "Could not check the code right now. Try again.";
}
