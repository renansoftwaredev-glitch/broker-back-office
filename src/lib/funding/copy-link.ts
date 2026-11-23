import "server-only";
import { getDemoAgency, getDemoClient } from "@/lib/data/load";
import { moduleOn } from "@/lib/plans/entitlements";

/**
 * Ruling EN938 (funding F-2 spec §16 as amended): where a client email can never really go, the deal page shows the client's or owner's link
 * to copy and the server makes it, instead of the Send dialog: a typed demo client (a demo_prospects row, DS-9), a demo agency's client (its
 * sends are recorded "Demo: not sent", EN283) and a client without the lender hub (EN904: the approval needs it). One rule for the page and
 * the server: "demo" or "no_hub", why no email goes; null, the email goes.
 */
export async function copyLinkReason(clientId: number): Promise<"demo" | "no_hub" | null> {
  const [typed, agency, hub] = await Promise.all([getDemoClient(clientId), getDemoAgency(clientId), moduleOn(clientId, "lender_hub")]);
  return typed || agency ? "demo" : hub ? null : "no_hub";
}
