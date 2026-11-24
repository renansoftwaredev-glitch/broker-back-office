// Grant writer Phase 4 Task 12 (spec §10.6; contract §8.2): whether the research an input froze is still current. Model jobs and their
// requests ask before any spend, and stop (stale, GR101) when it is not. Task 26b (rulings S3-d, S3-e, S3-g): a phase3 input asks Phase 3.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json, Tables } from "@/lib/database.types";
import { packetIsCurrent, quotedUnder, usableQuoteWords } from "@/lib/grants/handoff/packet";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { localDate } from "@/lib/time";
import type { WriterInputV1 } from "./packet-v1";

export type InputRow = Pick<Tables<"grant_writer_inputs">, "id" | "application_id" | "origin" | "superseded_at" | "packet">;
type Frozen = Pick<WriterInputV1["packet"], "versions" | "aiUse" | "guidance"> & { strategy: Pick<WriterInputV1["packet"]["strategy"], "briefId"> };

/** Of a stored input, only what inputCurrent reads (Task 26b fix round 1, M4; Task 26c fix round 1, T26c-a: the brief it names), never the
 *  whole packet; currencyRow gives the row inputCurrent takes. */
export const CURRENCY_SELECT = "id, application_id, origin, superseded_at, versions:packet->packet->versions, aiUse:packet->packet->aiUse, guidance:packet->packet->guidance, briefId:packet->packet->strategy->briefId";
export const currencyRow = <R extends { versions: Json; aiUse: Json; guidance: Json; briefId: Json }>({ versions, aiUse, guidance, briefId, ...rest }: R) =>
  ({ ...rest, packet: { packet: { versions, aiUse, guidance, strategy: { briefId } } } });

const ITEM_LICENCE = "id, licence_status, licence_scope, licence_expires_on, revoked_at, max_quote_words";
// A read's rows; an error or no row throws with the code only.
function read<T>(r: { data: T | null; error: { code?: string } | null }, what: string): NonNullable<T> {
  if (r.error || r.data === null) throw new Error(`Could not ${what} (database error ${r.error?.code ?? "none"})`);
  return r.data as NonNullable<T>;
}

/** Fix round 1 (review M2): grant_packet_flags' disclosure_rule_ids, every fresh disclosure rule's id (asked of Phase 3 as contract row A10;
 *  private.grant_writer_disclosure_rule_ids is the SQL twin). Missing or malformed, it throws named words, never a TypeError. */
export function disclosureRuleIds(flags: unknown): number[] {
  const ids = flags !== null && typeof flags === "object" ? (flags as { disclosure_rule_ids?: unknown }).disclosure_rule_ids : undefined;
  if (!idList(ids)) throw new Error("The research's flags hold no list of fresh disclosure rules.");
  return ids;
}
const idList = (x: unknown): x is number[] => Array.isArray(x) && x.every((n) => Number.isSafeInteger(n) && n >= 0);
type Flags = { retrievable_item_ids: number[]; disclosure_rule_ids: number[] };
// delta review M8: the two lists inputCurrent reads, each an id list; a missing or malformed one is not current, as the SQL twin answers
const flagsOk = (f: unknown): f is Flags => f !== null && typeof f === "object" && idList((f as Partial<Flags>).retrievable_item_ids) && idList((f as Partial<Flags>).disclosure_rule_ids);

// A fixture input is current while no newer input supersedes it: its versions name hand-written negative ids that match no row. A phase3
// input is current only while (a) Phase 3's packetIsCurrent holds for the versions it froze, which also reads its nine blocks (ruling T26b-a
// puts them in the SQL twin too), and (Task 26c fix round 1, ruling T26c-a) the brief the guide reads (the newest ready, approved or stale
// one) is the one the input names, as the SQL twin compares it; (b) the funder's AI gate gives the same rule, scope and rule id, its disclosure wording is the join of
// every fresh disclosure rule's wording cut to its source's licence, as Phase 3's builder joins it, and (fix round 1, M1) those rules are the
// ones the input lists; and (c) every guidance section it holds is still one Phase 3's getSection returns (grant_packet_flags'
// retrievable_item_ids), its licence in term on the client's day, and (fix round 1, I1) with the words the input may quote from it unchanged.
// A worker's ScopedDb (the service role, which may not read the packet's flags) asks the SQL twin, public.grant_writer_input_current;
// tests/integration/grants/writer-contract.test.ts holds the two equal.
export async function inputCurrent(db: SupabaseClient<Database> | ScopedDb, input: InputRow): Promise<boolean> {
  if (input.superseded_at !== null) return false;
  if (input.origin === "fixture") return true;
  if (!("from" in db)) {
    const { data, error } = await db.rpc("grant_writer_input_current", { p_input_id: input.id });
    if (error) throw new Error(`Could not check the research (database error ${error.code ?? "unknown"})`);
    return data === true;
  }
  const appId = input.application_id;
  const p = (input.packet as { packet: Frozen }).packet;
  // each guidance section the input holds, with the words it may quote from it (an example with no section is no section)
  const held = [...p.guidance.examples.flatMap((e) => (e.sectionId === null ? [] : [{ id: e.sectionId, words: e.maxQuoteWords }])),
    ...p.guidance.sections.map((s) => ({ id: s.id, words: s.maxQuoteWords }))];
  const [current, brief, client, gate, flags, sections] = await Promise.all([
    packetIsCurrent(db, appId, p.versions),
    db.from("grant_strategy_briefs").select("id").eq("application_id", appId).in("status", ["ready", "approved", "stale"]).order("version", { ascending: false })
      .limit(1).maybeSingle().then((r) => {
        if (r.error) throw new Error(`Could not read the brief (database error ${r.error.code ?? "none"})`);
        return r.data;
      }),
    db.from("grant_applications").select("client_id").eq("id", appId).single().then((r) => read(r, "read the application"))
      .then(async (a) => read<{ timezone: string }>(await db.from("clients").select("timezone").eq("id", a.client_id).single(), "read the client")),
    db.rpc("grant_ai_drafting_scope", { p_application_id: appId }).then((r) => read(r, "read the AI rule")),
    db.rpc("grant_packet_flags", { p_application_id: appId }).then((r) => {
      if (r.error) throw new Error(`Could not read the packet's flags (database error ${r.error.code ?? "none"})`);
      return r.data as unknown;
    }),
    held.length === 0 ? []
      : db.from("grant_knowledge_sections").select(`id, item:grant_knowledge_items!grant_knowledge_sections_item_id_fkey(${ITEM_LICENCE})`)
        .in("id", held.map((h) => h.id)).then((r) => read(r, "read the guidance sections")),
  ]);
  if (!current || brief?.id !== p.strategy.briefId || !flagsOk(flags)) return false;
  const today = localDate(new Date(), client.timezone);
  const now = gate[0];
  if (!now || now.rule !== p.aiUse.rule || now.scope !== p.aiUse.scope || now.rule_id !== p.aiUse.ruleId) return false;
  const items = new Map(sections.map((s) => [s.id, Array.isArray(s.item) ? s.item[0] : s.item]));
  const inForce = (h: (typeof held)[number]) => {
    const k = items.get(h.id);
    return !!k && flags.retrievable_item_ids.includes(k.id) && (k.licence_expires_on === null || k.licence_expires_on >= today)
      && usableQuoteWords(k, today) === h.words;
  };
  if (!held.every(inForce)) return false;
  const disclosures = await disclosuresNow(db, disclosureRuleIds(flags), today);
  return p.aiUse.disclosureText === disclosures.text && sameList(p.aiUse.disclosures.map((d) => d.ruleId), disclosures.ruleIds);
}

const sameList = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i]);

// The disclosures Phase 3's builder sends now: each fresh rule whose source the caller reads, in id order (ruleIds), and their wordings,
// each cut to its source's licence on the client's day (quotedUnder), the nulls left out, joined by a blank line; null when none is left.
async function disclosuresNow(db: SupabaseClient<Database>, ruleIds: number[], today: string): Promise<{ text: string | null; ruleIds: number[] }> {
  if (ruleIds.length === 0) return { text: null, ruleIds: [] };
  const rules = read(await db.from("grant_ai_use_rules").select("id, disclosure_text, item_id").in("id", ruleIds).order("id"), "read the AI rules");
  const items = read(await db.from("grant_knowledge_items").select(ITEM_LICENCE).in("id", [...new Set(rules.map((r) => r.item_id))]), "read the AI rules' sources");
  const sent = rules.flatMap((r) => {
    const source = items.find((k) => k.id === r.item_id);
    return source ? [{ id: r.id, text: quotedUnder(r.disclosure_text, source, today) }] : [];
  });
  const worded = sent.flatMap((d) => (d.text === null ? [] : [d.text]));
  return { text: worded.length === 0 ? null : worded.join("\n\n"), ruleIds: sent.map((d) => d.id) };
}
