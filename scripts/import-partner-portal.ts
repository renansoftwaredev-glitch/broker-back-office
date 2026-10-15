// Task 94e: brings the old partner portal's partners and referrals into a client's partner program. Run by Renan, never by an agent on a
// real database. Steps and the export command: docs/partner-portal-cutover.md.
//
// Usage: npx tsx scripts/import-partner-portal.ts <export.db> --client <id> [--apply] [--target <supabase host>]
//   <export.db>  a copy of the old portal's SQLite database, opened read-only
//   --client     the CRM client whose partner program receives them (the program must exist: Partners page, "Start the program")
//   --apply      write; without it the run is a dry run and writes nothing
//   --target     needed when NEXT_PUBLIC_SUPABASE_URL is not on this machine: the URL's host, typed out, so a hosted database is never
//                written by accident
//
// What it does (review §4.6, EN181, EN182, EN210, EN212b):
//  * Partners: admin rows are skipped (staff are CRM members). Each other row becomes a partner with its old TP code, kind "other",
//    active or paused, Earns commission = No (the old portal paid nobody), no agreement or W-9 (they sign again through the portal), and
//    one sign-in person with the old email (lower case). Sign-in links and sessions are not copied: everyone signs in fresh. A person is
//    added only with a partner this run adds, or to a partner that has none, so a re-run never gives a sign-in back to an email staff
//    changed since (review I1).
//  * Referrals: the contact comes from sync_map (the GoHighLevel import must run first). No contact found: kept with none, listed by old
//    id. A deal is linked only to a referral the old portal created a contact for (outcome "created"; an old "existing_contact" waits as
//    a claim, and the claim's decision links a deal, as in the new portal, review I2), and never to a credit-repair-only one: the
//    contact's newest deal in a program pipeline that no referral holds yet. The old consent was the partner's word, not the owner's
//    double opt-in, so no consent is written (owner_consent_at stays empty); its version and the hash of its text are kept. The old
//    portal asked no business name or purpose: "Not recorded", and "Not sure yet", or "Credit repair (old portal)" for a
//    credit-repair-only referral, so staff can tell (EN222). A credit-repair-only "existing_contact" referral comes in as a declined
//    claim (decided at import), so no one can link it to a funding deal (review I3).
//  * No engine event, alert or email: these are history, not new referrals.
//  * Again with --apply adds nothing: a partner is found by its code, its person by email, a referral by partner, date and names
//    (ceiling: two old referrals by one partner in the same second with the same names come in as one; in practice a double submit).
//  * The output is counts and old row ids only: never a name, an email or a partner code. A database error prints its code, not its text.
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { isLocalUrl, serviceClient } from "./shared";

type Db = SupabaseClient<Database>;

// The old portal's consent text (its src/referrals.js, version v1): kept as a hash, as the new portal keeps the text it shows.
const OLD_CONSENT_TEXT = "This person asked me to refer them and agreed to be contacted by Trifecta.";
const OLD_CONSENT_SHA = createHash("sha256").update(OLD_CONSENT_TEXT, "utf8").digest("hex");
const NOT_RECORDED = "Not recorded";
const PURPOSE = "Not sure yet";
const CREDIT_PURPOSE = "Credit repair (old portal)";

type OldPartner = { id: number; partner_code: string | null; name: string; email: string; is_admin: number; active: number };
type OldReferral = {
  id: number;
  partner_id: number;
  ghl_contact_id: string | null;
  first_name: string;
  last_name: string;
  interest: string;
  outcome: string;
  consent_text_version: string;
  created_at: string;
};

export type Report = {
  apply: boolean;
  partners: { add: number; already: number; admins: number; skipped: string[] };
  referrals: { add: number; already: number; noContact: number[]; creditOnly: number; orphans: number[]; skipped: string[] };
};

/** Null when the run may go on; else why not. Local (this machine) needs nothing; anything else needs --target with its exact host. */
export function targetProblem(url: string, target: string | undefined): string | null {
  if (!URL.canParse(url)) return "Refusing to run: NEXT_PUBLIC_SUPABASE_URL is not an address. Nothing was changed.";
  const host = new URL(url).host;
  if (target === undefined) {
    return isLocalUrl(url)
      ? null
      : `Refusing to run: NEXT_PUBLIC_SUPABASE_URL points at ${host}, which is not this machine. To import there on purpose, add --target ${host}. Nothing was changed.`;
  }
  return target === host ? null : `Refusing to run: --target ${target} does not match NEXT_PUBLIC_SUPABASE_URL (${host}). Nothing was changed.`;
}

/** The old portal's partners and referrals, read from a copy of its database opened read-only. */
export function readOldPortal(path: string): { partners: OldPartner[]; referrals: OldReferral[] } {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const partners = db.prepare("SELECT id, partner_code, name, email, is_admin, active FROM partners ORDER BY id").all() as unknown as OldPartner[];
    const referrals = db
      .prepare("SELECT id, partner_id, ghl_contact_id, first_name, last_name, interest, outcome, consent_text_version, created_at FROM referrals ORDER BY id")
      .all() as unknown as OldReferral[];
    return { partners, referrals };
  } finally {
    db.close();
  }
}

// The new tables' own checks, so a row that would not fit is listed instead of stopping the run.
const length = (text: string) => Array.from(text).length;
const fitsName = (text: string, max: number, strict: boolean) =>
  length(text) >= 1 && length(text) <= max && !(strict ? /[\u0000-\u001f\u007f<>]/ : /[\u0000-\u001f\u007f]/).test(text);
const fitsEmail = (email: string) => email.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);

// A database error: its code and the step, never its text (which can carry the row's values).
function dbError(step: string, error: { code?: string } | null): Error {
  return new Error(`The import stopped: database error ${error?.code || "unknown"} while ${step}. Check the address and the key. What was written before stays; run the same command again once it is fixed (nothing is added twice).`);
}
async function must<T>(step: string, query: PromiseLike<{ data: T; error: { code?: string } | null }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw dbError(step, error);
  return data;
}
const list = async <T>(step: string, query: PromiseLike<{ data: T[] | null; error: { code?: string } | null }>): Promise<T[]> => (await must(step, query)) ?? [];

export async function importPartnerPortal(db: Db, clientId: number, old: ReturnType<typeof readOldPortal>, apply: boolean): Promise<Report> {
  const report: Report = {
    apply,
    partners: { add: 0, already: 0, admins: 0, skipped: [] },
    referrals: { add: 0, already: 0, noContact: [], creditOnly: 0, orphans: [], skipped: [] },
  };
  const program = await must("reading the partner program", db.from("partner_programs").select("pipeline_keys").eq("client_id", clientId).maybeSingle());
  if (!program) throw new Error(`No partner program for client ${clientId}. Start it on the client's Partners page first. Nothing was changed.`);
  const pipelineIds = (await list("reading the program's pipelines", db.from("pipelines").select("id").eq("client_id", clientId).in("key", program.pipeline_keys))).map((p) => p.id);

  // old partner id -> the new partner and person (null in a dry run when they would be added now)
  const imported = new Map<number, { partnerId: number | null; userId: number | null }>();
  for (const p of old.partners) {
    if (p.is_admin) {
      report.partners.admins++;
      continue;
    }
    const code = p.partner_code ?? "";
    const name = p.name.trim();
    const email = p.email.trim().toLowerCase();
    if (!/^[A-Z]{1,4}-[0-9]{1,9}$/.test(code) || !fitsName(name, 200, false) || !fitsEmail(email)) {
      report.partners.skipped.push(`old partner ${p.id} (its code, name or email does not fit the new portal)`);
      continue;
    }
    const partner = await must("looking up a partner", db.from("partners").select("id").eq("client_id", clientId).eq("code", code).maybeSingle());
    const user = await must("looking up a sign-in person", db.from("partner_users").select("id, partner_id").eq("client_id", clientId).eq("email", email).maybeSingle());
    if (user && user.partner_id !== partner?.id) {
      report.partners.skipped.push(`old partner ${p.id} (its email already signs in for another partner of this program)`);
      continue;
    }
    let partnerId = partner?.id ?? null;
    if (partner) report.partners.already++;
    else {
      report.partners.add++;
      if (apply) {
        const row = { client_id: clientId, code, name, kind: "other", status: p.active ? "active" : "paused", earns_commission: false };
        partnerId = (await must(`adding old partner ${p.id}`, db.from("partners").insert(row).select("id").single()))!.id; // single(): a row, or an error
      }
    }
    // I1: a person only with a partner this run adds, or for a partner that has none (a run that stopped between the two inserts); never
    // again for a partner whose person staff changed since
    let userId = user?.id ?? null;
    if (!user && partner) {
      const people = await list("looking up a partner's person", db.from("partner_users").select("id").eq("client_id", clientId).eq("partner_id", partner.id).order("id").limit(1));
      userId = people[0]?.id ?? null;
    }
    if (userId === null && apply) {
      userId = (await must(`adding old partner ${p.id}'s person`, db.from("partner_users").insert({ client_id: clientId, partner_id: partnerId!, name, email }).select("id").single()))!.id;
    }
    imported.set(p.id, { partnerId, userId });
  }

  const heldDeals = new Set<number>(); // deals this run gave a referral (a dry run writes none, so it remembers them here)
  for (const r of old.referrals) {
    const owner = imported.get(r.partner_id);
    if (!owner) {
      report.referrals.orphans.push(r.id);
      continue;
    }
    const first = r.first_name.trim();
    const last = r.last_name.trim();
    const at = Date.parse(r.created_at);
    if (!fitsName(first, 50, true) || !fitsName(last, 50, true) || Number.isNaN(at) || r.consent_text_version !== "v1" || !["created", "existing_contact"].includes(r.outcome)) {
      report.referrals.skipped.push(`old referral ${r.id} (its names, date, consent version or outcome do not fit the new portal)`);
      continue;
    }
    const createdAt = new Date(at).toISOString();
    if (owner.partnerId !== null) {
      const found = await list(
        `looking up old referral ${r.id}`,
        db.from("referrals").select("id").eq("client_id", clientId).eq("partner_id", owner.partnerId).eq("created_at", createdAt).eq("first_name", first).eq("last_name", last).limit(1),
      );
      if (found.length) {
        report.referrals.already++;
        continue;
      }
    }

    let contactId: number | null = null;
    if (r.ghl_contact_id) {
      const mapped = await list(
        `matching old referral ${r.id}`,
        db.from("sync_map").select("local_id").eq("client_id", clientId).in("record_type", ["contact", "contact_alias"]).eq("ghl_id", r.ghl_contact_id).limit(1),
      );
      if (mapped[0]) {
        const contact = await must(`matching old referral ${r.id}`, db.from("contacts").select("id").eq("client_id", clientId).eq("id", mapped[0].local_id).maybeSingle());
        contactId = contact?.id ?? null;
      }
    }
    if (contactId === null) report.referrals.noContact.push(r.id);

    // I2, I3: a deal only for a referral the old portal created a contact for, and never for credit repair only
    const creditOnly = r.interest === "credit";
    const outcome = creditOnly && r.outcome === "existing_contact" ? "claim_declined" : r.outcome;
    if (creditOnly) report.referrals.creditOnly++;
    let dealId: number | null = null;
    if (!creditOnly && r.outcome === "created" && contactId !== null && pipelineIds.length) {
      const deals = await list(
        `finding old referral ${r.id}'s deal`,
        db.from("opportunities").select("id").eq("client_id", clientId).eq("contact_id", contactId).in("pipeline_id", pipelineIds).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(20),
      );
      const ids = deals.map((d) => d.id);
      const held = ids.length
        ? (await list(`finding old referral ${r.id}'s deal`, db.from("referrals").select("opportunity_id").eq("client_id", clientId).in("opportunity_id", ids))).map((x) => x.opportunity_id)
        : [];
      dealId = ids.find((id) => !held.includes(id) && !heldDeals.has(id)) ?? null;
      if (dealId !== null) heldDeals.add(dealId);
    }

    report.referrals.add++;
    if (apply) {
      const row = {
        client_id: clientId,
        partner_id: owner.partnerId!,
        partner_user_id: owner.userId,
        source: "form",
        contact_id: contactId,
        opportunity_id: dealId,
        first_name: first,
        last_name: last,
        business_name: NOT_RECORDED,
        purpose: creditOnly ? CREDIT_PURPOSE : PURPOSE,
        outcome,
        decided_at: outcome === "claim_declined" ? new Date().toISOString() : null,
        consent_version: "v1",
        consent_sha256: OLD_CONSENT_SHA,
        created_at: createdAt,
      };
      await must(`adding old referral ${r.id}`, db.from("referrals").insert(row).select("id").single());
    }
  }
  return report;
}

/** What the run prints: counts and old row ids, nothing else. */
export function formatReport(report: Report): string {
  const done = report.apply ? "added" : "to add";
  const p = report.partners;
  const r = report.referrals;
  const lines = [
    report.apply ? "Import done." : "Dry run: nothing was written. Run the same command with --apply to import.",
    `Partners: ${p.add} ${done}, ${p.already} already imported, ${p.admins} admin row${p.admins === 1 ? "" : "s"} skipped, ${p.skipped.length} not imported.`,
    `Referrals: ${r.add} ${done}, ${r.already} already imported, ${r.orphans.length + r.skipped.length} not imported.`,
  ];
  if (r.noContact.length) lines.push(`  Kept without a contact (their GoHighLevel contact is not in the CRM), old referral ids: ${r.noContact.join(", ")}`);
  if (r.creditOnly) lines.push(`  For credit repair only (kept, never linked to a funding deal; one that was already a contact is filed as a declined claim): ${r.creditOnly}`);
  if (r.orphans.length) lines.push(`  Not imported, referred by a row that was not imported (an admin or a skipped partner), old referral ids: ${r.orphans.join(", ")}`);
  for (const why of [...p.skipped, ...r.skipped]) lines.push(`  Not imported: ${why}`);
  return lines.join("\n");
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { client: { type: "string" }, apply: { type: "boolean", default: false }, target: { type: "string" } },
  });
  const clientId = Number(values.client);
  if (positionals.length !== 1 || !Number.isSafeInteger(clientId) || clientId < 1) {
    throw new Error("Usage: npx tsx scripts/import-partner-portal.ts <export.db> --client <id> [--apply] [--target <supabase host>]");
  }
  const db = serviceClient(); // reads the environment, else .env.local; makes no request yet
  const problem = targetProblem(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", values.target);
  if (problem) throw new Error(problem);
  const old = readOldPortal(positionals[0]!);
  console.log(formatReport(await importPartnerPortal(db, clientId, old, values.apply)));
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("scripts/import-partner-portal.ts")) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : "The import stopped.");
    process.exit(1);
  });
}
