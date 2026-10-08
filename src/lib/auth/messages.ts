import type { AuthError } from "@supabase/supabase-js";

// Plain-language text for a failed TOTP check (shared by the code and enrollment pages).
export function codeErrorMessage(error: AuthError) {
  return error.code === "mfa_verification_failed"
    ? "That code is wrong or has expired. Check the code in your app and try again."
    : "Could not check the code right now. Try again.";
}
