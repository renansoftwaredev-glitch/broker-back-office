// The session cookie of every Supabase client (Task QF-4, QA-2 SL1 and SL2): SameSite=Lax, 7 days (it was @supabase/ssr's 400) and Secure
// whenever the app runs over https (local http keeps working). Every token refresh writes it again, so it ends 7 days after the last use;
// Supabase's own session time-box is Renan's setting. HttpOnly stays off: the sign-in, MFA, sign-out and import pages use the browser
// client, which reads it.
export const sessionCookie = (https: boolean) => ({ sameSite: "lax" as const, maxAge: 7 * 24 * 60 * 60, secure: https });
