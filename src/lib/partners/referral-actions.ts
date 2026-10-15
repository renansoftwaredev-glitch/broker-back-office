"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { csrfMatches, isProgramCode, partnerPath, SEARCH_COOKIE, SESSION_COOKIE } from "./auth";
import { appOrigin, programByCode } from "./portal";
import type { ReferralState } from "./referral-form";
import { submitReferral } from "./referrals";

// The two referral forms' posts (Task 94b; spec §9.5). Server actions, so a refused post shows the form again with the reasons and the
// entries kept, with or without JavaScript. Every post must carry the app's own Origin (Next checks it against the host too); the
// partner's form also carries the session's CSRF token. The bound code and link code come back from the browser, so they are only ever
// looked up, never trusted. After a referral is stored the page moves on (a refresh never sends it twice) and the emails go after the
// answer.

async function request(): Promise<{ origin: boolean; ip: string | null; userAgent: string | null }> {
  const h = await headers();
  return {
    origin: h.get("origin") === appOrigin(),
    ip: h.get("x-forwarded-for")?.split(",")[0]?.trim().slice(0, 100) || null,
    userAgent: h.get("user-agent")?.slice(0, 500) ?? null,
  };
}

const REFUSED: ReferralState = { error: "This page could not send the referral. Reload it and try again." };

/** "Send referral" on the signed-in partner's form. */
export async function referFromPartner(code: string, _previous: ReferralState, form: FormData): Promise<ReferralState> {
  const { origin, ip, userAgent } = await request();
  const sessionToken = (await cookies()).get(SESSION_COOKIE)?.value ?? "";
  if (!origin || !csrfMatches(sessionToken, form.get("csrf"))) return REFUSED;
  const program = await programByCode(code);
  if (!program) return REFUSED;
  const outcome = await submitReferral({ code, program: program.name, form, ip, userAgent, sessionToken });
  if (!outcome.ok) return outcome.state;
  after(outcome.mail);
  redirect(partnerPath(code, "/referrals?sent=1"));
}

/** "Send my details" on a partner's public referral link. A filled hidden field (a bot) gets the thank-you page and nothing is stored. */
export async function referFromLink(code: string, refCode: string, _previous: ReferralState, form: FormData): Promise<ReferralState> {
  const { origin, ip, userAgent } = await request();
  if (!origin || !/^[a-z0-9]{12,32}$/.test(refCode)) return REFUSED;
  const program = await programByCode(code); // null for a malformed code too
  if (!program) return REFUSED;
  if (String(form.get("website") ?? "") !== "") redirect(partnerPath(code, `/r/${refCode}?sent=1`));
  const outcome = await submitReferral({ code, program: program.name, form, ip, userAgent, refCode });
  if (!outcome.ok) return outcome.state;
  after(outcome.mail);
  redirect(partnerPath(code, `/r/${refCode}?sent=1`));
}

/** "Search" on "My referrals" (Task 92-7, C38): the words go in a post and an HttpOnly cookie under the program's path for 30 minutes, so the
 *  page's address never carries a name. An empty search clears it; a post from another site sets nothing. */
export async function searchReferrals(code: string, form: FormData): Promise<void> {
  if (!isProgramCode(code)) redirect("/");
  if ((await headers()).get("origin") === appOrigin()) {
    const q = String(form.get("q") ?? "").trim().slice(0, 100);
    (await cookies()).set(SEARCH_COOKIE, q, {
      httpOnly: true,
      sameSite: "lax",
      secure: appOrigin().startsWith("https:"),
      path: partnerPath(code),
      maxAge: q ? 1800 : 0,
    });
  }
  redirect(partnerPath(code, "/referrals"));
}
