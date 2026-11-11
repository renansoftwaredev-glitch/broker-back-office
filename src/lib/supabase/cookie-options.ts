// The session cookie of every Supabase client (Task QF-4, QA-2 SL1 and SL2): SameSite=Lax and Secure whenever the app runs over https
// (local http keeps working), through cookieOptions. HttpOnly stays off: the sign-in, MFA, sign-out and import pages use the browser client,
// which reads it.
export const sessionCookie = (https: boolean) => ({ sameSite: "lax" as const, secure: https });

// Its lifetime, 7 days (fix round 1, I1): @supabase/ssr 0.12.7 replaces a cookieOptions.maxAge with its own 400 days, so every client's
// setAll writes it here. Every token refresh writes the cookie again, so it ends 7 days after the last use; Supabase's own session time-box
// is Renan's setting. A removal (maxAge 0: sign-out, a stale chunk) stays a removal.
export const WEEK = 7 * 24 * 60 * 60;
export const weekLong = <T extends { maxAge?: number }>(options: T): T => ({ ...options, maxAge: options.maxAge === 0 ? 0 : WEEK });
