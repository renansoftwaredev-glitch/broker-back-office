// The funding footer (Task F1-1, funding spec §9): every email a funding client sends ends with its business's legal name, address and
// phone, from Funding, Broker profile (broker_profiles, which the funding client edits): "Trifecta Funding LLC · 100 Example St, Orlando,
// FL 32801 · (407) 555-0100". Florida's ad rule and CAN-SPAM's physical address [S2 §1N, §3.2]; one footer on every email is simpler than
// judging each one. Warn first, refuse only marketing (I7): with no address a transactional email still goes, without the line, and the
// owners and admins get one alert a day; a marketing email is refused with FN001. Only the business's public facts, never a person's data.
// No server imports: the four footed email paths (src/lib/automation/one-off.ts, step.ts, src/lib/signing/mail.ts, src/lib/partners/mail.ts;
// pinned by tests/unit/funding/email-paths.test.ts) and the run's client facts (src/lib/automation/run.ts) use it.
import { formatPhone } from "@/lib/contacts/phone";
import type { ScopedDb } from "@/lib/sync/scoped-db";

export const FUNDING_PACK = "funding";

export type FooterFacts = {
  clientName: string; // clients.name, when the broker profile has no legal name
  legalName: string | null;
  dba: string | null;
  address: string | null;
  phone: string | null; // broker_profiles.phone, E.164
  locationPhone: string | null; // the client's first location's, when the broker profile has none (as /b/ shows it)
};

// What a funding email without the line tells the owners, and the "needs you" fact Funding HQ shows (F1-2c's card).
export const FOOTER_MISSING = "Add the business address in Broker profile: funding emails go without it.";

// an address on several lines reads as one, its lines joined by commas
const oneLine = (text: string | null) =>
  (text ?? "").split(/[\r\n]+/).map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean).join(", ");

/** The footer line, or null when the broker profile has no address. */
export function fundingFooter(f: FooterFacts): string | null {
  const address = oneLine(f.address);
  if (!address) return null;
  const legal = oneLine(f.legalName) || oneLine(f.clientName);
  const dba = oneLine(f.dba);
  const name = dba && dba !== legal ? `${dba}, a trade name of ${legal}` : legal;
  return [name, address, fundingPhone(f)].filter(Boolean).join(" · ");
}

/** The business's phone as its footer shows it: the broker profile's, else the first location's; null with neither (C448, C450). */
export const fundingPhone = (f: Pick<FooterFacts, "phone" | "locationPhone">): string | null => formatPhone(f.phone?.trim() || f.locationPhone?.trim() || null) || null;

export type Footed = { ok: true; body: string; warn: boolean } | { ok: false; code: "FN001" };

/**
 * A funding client's email body with the footer as its last paragraph (after a marketing email's unsubscribe line). Without a footer a
 * marketing email is refused (FN001) and any other goes as it is, `warn` set so its sender tells the owners.
 */
export function footedEmail(body: string, footer: string | null, purpose: string): Footed {
  if (footer) return { ok: true, body: `${body}\n\n${footer}`, warn: false };
  return purpose === "marketing" ? { ok: false, code: "FN001" } : { ok: true, body, warn: true };
}

/** The footer of this client from its broker profile (none saved: null, as with no address). */
export async function loadFundingFooter(db: ScopedDb, client: { name: string; locationPhone: string | null }): Promise<string | null> {
  return (await loadFundingContact(db, client)).footer;
}

/**
 * The footer, the phone it shows and the broker profile's own email, from one read of the broker profile (Task F1-2f: the portal's
 * disclosure, C448 and fix round 1 M2; the application page, C450).
 */
export async function loadFundingContact(
  db: ScopedDb,
  client: { name: string; locationPhone: string | null },
): Promise<{ footer: string | null; phone: string | null; email: string | null }> {
  const { data, error } = await db.select("broker_profiles", "legal_name, dba, address, phone, email").maybeSingle();
  if (error) throw Object.assign(new Error("Could not read the broker profile"), { code: error.code });
  const p = (data ?? {}) as { legal_name?: string | null; dba?: string | null; address?: string | null; phone?: string | null; email?: string | null };
  const facts = { clientName: client.name, legalName: p.legal_name ?? null, dba: p.dba ?? null, address: p.address ?? null, phone: p.phone ?? null, locationPhone: client.locationPhone };
  return { footer: fundingFooter(facts), phone: fundingPhone(facts), email: p.email?.trim() || null };
}

/**
 * A plain transactional email of this client with its footer, for the senders outside sendOneOff and the engine's email step (the signing
 * and partner emails; fix round 1, EN652 I2). `client` is the email's client as the caller read it: any other pack's body comes back as it
 * is and nothing more is read. `warn`: no address, so the caller tells the owners once the email went (tellFooterMissing; review m1).
 */
export async function footedPlain(db: ScopedDb, client: { name: string; pack_key: string | null } | null | undefined, body: string): Promise<{ body: string; warn: boolean }> {
  if (client?.pack_key !== FUNDING_PACK) return { body, warn: false };
  const location = await db.select("locations", "phone").order("id").limit(1).maybeSingle();
  if (location.error) throw Object.assign(new Error("Could not read the business's phone"), { code: location.error.code });
  const footer = await loadFundingFooter(db, { name: client.name, locationPhone: (location.data as { phone: string | null } | null)?.phone ?? null });
  const out = footedEmail(body, footer, "transactional");
  return out.ok ? { body: out.body, warn: out.warn } : { body, warn: false }; // a transactional email is never refused
}

/**
 * One alert a day [A] to each owner and admin of a funding client whose email went without the footer (FOOTER_MISSING, linked to Broker
 * profile). notification_add keeps one per key, so the day's key makes it once a day. A failure is logged by code and never stops the
 * email, which already may go.
 */
// ponytail: the day is UTC's, not the client's zone; an owner may get a second alert near midnight in their zone.
export async function tellFooterMissing(db: ScopedDb, clientId: number, now: number, log: Pick<Console, "error"> = console): Promise<void> {
  try {
    const people = await db.rpc("engine_owners_and_admins", {});
    if (people.error) throw people.error;
    const day = new Date(now).toISOString().slice(0, 10);
    for (const user of ((people.data as string[] | null) ?? []).slice(0, 50)) {
      const { error } = await db.rpc("notification_add", { p_user_id: user, p_text: FOOTER_MISSING, p_link: `/clients/${clientId}/funding/profile`, p_engine_key: `funding-footer:${day}:${user}` });
      if (error) throw error;
    }
  } catch (failure) {
    log.error("funding footer: the owners were not told", { code: (failure as { code?: unknown })?.code ?? "UNEXPECTED", clientId });
  }
}
