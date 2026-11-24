// The program directory (Funding Task 19) loaded into a funding client's lender tables (Task 21, ruling FR37(b), carry 2), and what the
// broker profile and the program hub read (Task 22). Not a "use server" file: it takes the caller's Supabase client, and an export there
// would be callable from the browser.
import type { SupabaseClient } from "@supabase/supabase-js";
import { dbFailure, fail } from "@/lib/actions/common";
import type { Database } from "@/lib/database.types";
import type { LenderStatus } from "@/lib/funding/match";
import { type BrokerFigures, brokerFigures, DIRECTORY, type DirectoryProgram } from "@/lib/funding/programs";
import { addDays } from "@/lib/time";

type DbError = { code?: string; message?: string };

// The lender screens, the program hub and the broker profile are for funding clients (their pages answer 404 for any other); an action
// ends with `refusal` for a client on another pack. A client the caller cannot see reads as no row and goes on to the write, which
// row-level security refuses as it refuses any other.
export async function requireFundingClient(db: SupabaseClient<Database>, clientId: number, refusal: string) {
  const { data: client, error } = await db.from("clients").select("pack_key").eq("id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "check the client");
  if (client && client.pack_key !== "funding") throw fail(refusal);
}

const BROKER_PROFILE_COLUMNS =
  "legal_name, dba, entity_type, formed_on, address, website, privacy_policy_url, phone, email, sales_staff, states_served, trade_references, insurance_carrier, insurance_expires_on";

// What the broker profile, its computed figures and the application packs read (Task 22, spec §5.2): the profile row (null before it is
// first saved), the figures (brokerFigures: computed from records, never typed), the active lenders by name, and the broker's own vault
// items: numbers with no contact, and broker kit documents on no contact or deal. `today` is the client's local date (C469: the client's
// zone is read here, so a submission counts on the client's own day, whoever calls).
//  * Funded: won deals whose funding pack fields funded_on and funded_amount (cents) are set, as Mark funded writes them (Task 26),
//    funded in the last 90 days.
//  * Submissions: the client's submissions sent (submitted_at) since the start of the UTC day 30 days before today (a client's day 29 days
//    back starts up to 14 hours before UTC's, east of UTC); brokerFigures keeps the last 30 days on the client's calendar (Task 23, C469).
export async function loadBroker(db: SupabaseClient<Database>, clientId: number, today: string) {
  const mine = { client_id: clientId };
  const [profile, funded, active, values, kit, sent, zone] = await Promise.all([
    db.from("broker_profiles").select(BROKER_PROFILE_COLUMNS).match(mine).maybeSingle(),
    db
      .from("opportunities")
      .select("funded_on:custom->>funded_on, funded_amount:custom->funded_amount")
      .match({ ...mine, status: "won" })
      .gte("custom->>funded_on", addDays(today, -89)),
    db.from("lenders").select("name").match({ ...mine, status: "active" }).order("name"),
    db.from("vault_values").select("id, kind, last4, received_on, retain_until, disposed_at").match(mine).is("contact_id", null).order("id"),
    db
      .from("vault_documents")
      .select("id, class, file_name, status, received_on, uploaded_by, retain_until")
      .match({ ...mine, class: "broker_kit" })
      .is("contact_id", null)
      .is("opportunity_id", null)
      .order("id"),
    db.from("submissions").select("submitted_at").match(mine).gte("submitted_at", `${addDays(today, -30)}T00:00:00Z`),
    db.from("clients").select("timezone").eq("id", clientId).maybeSingle(),
  ]);
  const failed = [profile, funded, active, values, kit, sent, zone].find((result) => result.error);
  if (failed?.error) {
    console.error("could not load the broker profile", { code: failed.error.code }); // the code only: a message can carry row values
    throw new Error("Could not load the broker profile.");
  }
  const p = profile.data;
  const figures: BrokerFigures = brokerFigures(
    {
      formed_on: p?.formed_on ?? null,
      insurance_expires_on: p?.insurance_expires_on ?? null,
      website: p?.website ?? null,
      privacy_policy_url: p?.privacy_policy_url ?? null,
      funded: (funded.data ?? []).flatMap((d) =>
        typeof d.funded_on === "string" && Number.isSafeInteger(d.funded_amount) ? [{ funded_on: d.funded_on, cents: d.funded_amount as number }] : [],
      ),
      submissions: (sent.data ?? []).flatMap((s) => (s.submitted_at ? [{ submitted_at: s.submitted_at }] : [])),
      activeLenders: active.data?.length ?? 0,
    },
    today,
    zone.data?.timezone ?? "UTC",
  );
  return {
    profile: p,
    figures,
    activeLenders: (active.data ?? []).map((l) => l.name),
    values: values.data ?? [], // disposed ones too: the profile lists them as disposed of; the packs skip them
    kit: kit.data ?? [],
  };
}

// What a funding deal's Lenders section reads (Task 24): every lender of the client with its criteria rows, whether an agreement is
// active, and its first program by name (where "see how to join" leads); the deal's submissions, newest first; and the deal contact's
// vault numbers as metadata only (id, kind, last 4), which a package shows masked.
export async function loadDealLenders(db: SupabaseClient<Database>, clientId: number, dealId: number, contactId: number | null) {
  const mine = { client_id: clientId };
  const [lenders, submissions, values] = await Promise.all([
    db
      .from("lenders")
      .select("id, name, status, channel, bans_double_funding, lender_agreements(status), lender_criteria(*), lender_programs!lender_programs_client_id_lender_id_fkey(key, name)")
      .match(mine)
      .order("name"),
    // Task 25: each with its clocks, decline, stips (and whether the client answered them) and offers
    db
      .from("submissions")
      .select(
        "id, lender_id, product, channel, status, decline_code, packaged_at, submitted_at, decided_at, offer_at, funded_at, submission_stips(id, title, requested_on, due_on, status, document_requests(status, vault_document_id)), offers(id, amount_cents, net_disbursed_cents, total_repayment_cents, term_months, payment_cents, payment_frequency, fees_text, prepayment_text, personal_guarantee, collateral_text, holdback_text, rate_text, expires_on, payoff_cents, lender_fees_cents, payment_every, published_at, client_choice, chosen_at, chosen_by, chosen_note, disclosure_document_id, no_disclosure_reason)",
      )
      .match({ ...mine, opportunity_id: dealId })
      .order("id", { ascending: false })
      .order("id", { referencedTable: "submission_stips" })
      .order("id", { referencedTable: "offers" }),
    contactId === null
      ? Promise.resolve({ data: [], error: null })
      : db.from("vault_values").select("id, kind, last4, disposed_at").match({ ...mine, contact_id: contactId }).order("id"),
  ]);
  const failed = [lenders, submissions, values].find((result) => result.error);
  if (failed?.error) {
    console.error("could not load the deal's lenders", { code: failed.error.code }); // the code only: a message can carry row values
    throw new Error("Could not load the deal's lenders.");
  }
  return {
    lenders: (lenders.data ?? []).map(({ lender_agreements, lender_criteria, lender_programs, ...l }) => ({
      ...l,
      status: l.status as LenderStatus,
      hasActiveAgreement: lender_agreements.some((a) => a.status === "active"),
      criteria: lender_criteria,
      programKey: lender_programs.toSorted((a, b) => a.name.localeCompare(b.name, "en"))[0]?.key ?? null,
    })),
    submissions: submissions.data ?? [],
    values: values.data ?? [],
  };
}

// What the directory becomes: one lender per distinct lender name (status prospect, with its class), one program per directory row and
// one criteria row per criteria item, each named by its lender until the lender ids are known. Sources are copied as the research gives
// them ({ source, url, verified_on }); the table's check reads source and verified_on.
export function directoryRows(programs: readonly DirectoryProgram[]) {
  const classes = new Map<string, DirectoryProgram["lender_class"]>();
  for (const p of programs) if (!classes.has(p.lender)) classes.set(p.lender, p.lender_class);
  return {
    lenders: [...classes].map(([name, cls]) => ({ name, class: cls, status: "prospect" })),
    programs: programs.map(({ lender, key, name, type, url, verified_on, gates, products, reply_hours, reply_text, reply_source, method, questions }) => ({
      lender,
      row: { key, name, type, url, verified_on, gates, products, reply_hours, reply_text, reply_source, method, questions },
    })),
    criteria: programs.flatMap((p) => p.criteria.map((item) => ({ lender: p.lender, row: item }))),
  };
}

// Adds the directory's programs this client does not have yet (by program key), with their lenders and criteria. Every insert only adds
// what is missing (on conflict do nothing on each table's unique key), so a lender, program or criteria row already there, edited or
// not, is left as it is; a program already loaded brings nothing back, so a lender renamed since is not added again. `added` counts the
// programs added.
export async function addLenderDirectory(
  db: SupabaseClient<Database>,
  clientId: number,
  programs: readonly DirectoryProgram[] = DIRECTORY,
): Promise<{ added: number; error: null } | { added: 0; error: DbError }> {
  const loaded = await db.from("lender_programs").select("key").eq("client_id", clientId).in("key", programs.map((p) => p.key));
  if (loaded.error) return { added: 0, error: loaded.error };
  const have = new Set(loaded.data.map((p) => p.key));
  const rows = directoryRows(programs.filter((p) => !have.has(p.key)));
  if (rows.programs.length === 0) return { added: 0, error: null };

  const mine = { client_id: clientId };
  const lenders = await db.from("lenders").upsert(rows.lenders.map((l) => ({ ...mine, ...l })), { onConflict: "client_id,name", ignoreDuplicates: true });
  if (lenders.error) return { added: 0, error: lenders.error };
  const named = await db.from("lenders").select("id, name").eq("client_id", clientId).in("name", rows.lenders.map((l) => l.name));
  if (named.error) return { added: 0, error: named.error };
  const ids = new Map(named.data.map((l) => [l.name, l.id]));
  const lenderId = (name: string) => ids.get(name) ?? 0; // every name was just added or already there; 0 would fail the foreign key

  const added = await db
    .from("lender_programs")
    .upsert(rows.programs.map((p) => ({ ...mine, lender_id: lenderId(p.lender), ...p.row })), { onConflict: "client_id,key", ignoreDuplicates: true })
    .select("id");
  if (added.error) return { added: 0, error: added.error };
  if (rows.criteria.length > 0) {
    const criteria = await db
      .from("lender_criteria")
      .upsert(rows.criteria.map((c) => ({ ...mine, lender_id: lenderId(c.lender), ...c.row })), { onConflict: "client_id,lender_id,product", ignoreDuplicates: true });
    if (criteria.error) return { added: 0, error: criteria.error };
  }
  return { added: added.data.length, error: null };
}

// Funding HQ's files: the open ones, those funded since yearStart, and those with a link made since linksSince, oldest deal first, every
// one of them (C399), in pages of the API's 1,000 rows. Each page starts after the last deal id read (fix round 1, M4): a file that joins
// or leaves the files between two pages moves no other one across a page edge, so none is missed or read twice.
export async function fundingFiles(db: SupabaseClient<Database>, clientId: number, yearStart: string, linksSince: string) {
  const PAGE = 1000; // the API's max_rows
  const files: Database["public"]["Functions"]["funding_files"]["Returns"] = [];
  for (;;) {
    const last: number | undefined = files.at(-1)?.opportunity_id;
    const query = db.rpc("funding_files", { p_client_id: clientId }).or(`stage_kind.eq.open,funded_on.gte.${yearStart},link_created_at.gte.${linksSince}`);
    const { data, error } = await (last === undefined ? query : query.gt("opportunity_id", last)).order("opportunity_id").limit(PAGE);
    if (error) throw dbFailure(error, "load the funding files");
    files.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return files;
  }
}
