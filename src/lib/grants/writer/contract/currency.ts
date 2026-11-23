// Grant writer Phase 4 Task 12 (spec §10.6; contract §8.2): whether the research an input froze is still current. Model jobs and their
// requests ask before any spend, and stop (stale, GR101) when it is not. Task 26b (rulings S3-d, S3-e, S3-g): a phase3 input asks Phase 3.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Tables } from "@/lib/database.types";
import { packetIsCurrent, quotedUnder } from "@/lib/grants/handoff/packet";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { localDate } from "@/lib/time";
import type { WriterInputV1 } from "./packet-v1";

export type InputRow = Pick<Tables<"grant_writer_inputs">, "id" | "application_id" | "origin" | "superseded_at" | "packet">;
type Frozen = Pick<WriterInputV1["packet"], "versions" | "aiUse" | "guidance">;

const ITEM_LICENCE = "id, licence_status, licence_scope, licence_expires_on, revoked_at, max_quote_words";
// A read's rows; an error or no row throws with the code only.
function read<T>(r: { data: T | null; error: { code?: string } | null }, what: string): NonNullable<T> {
  if (r.error || r.data === null) throw new Error(`Could not ${what} (database error ${r.error?.code ?? "none"})`);
  return r.data as NonNullable<T>;
}

// A fixture input is current while no newer input supersedes it: its versions name hand-written negative ids that match no row. A phase3
// input is current only while (a) Phase 3's packetIsCurrent holds for the versions it froze, (b) the funder's AI gate gives the same rule,
// scope and rule id, and its disclosure wording is the join of every fresh disclosure rule's wording cut to its source's licence, as Phase
// 3's builder joins it, and (c) every guidance section it holds is still one Phase 3's getSection returns (grant_packet_flags'
// retrievable_item_ids), its licence in term on the client's day. A worker's ScopedDb (the service role, which may not read the packet's
// flags) asks the SQL twin, public.grant_writer_input_current; tests/integration/grants/writer-contract.test.ts holds the two equal.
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
  const sectionIds = [...p.guidance.examples.flatMap((e) => (e.sectionId === null ? [] : [e.sectionId])), ...p.guidance.sections.map((s) => s.id)];
  const [current, client, gate, flags, sections] = await Promise.all([
    packetIsCurrent(db, appId, p.versions),
    db.from("grant_applications").select("client_id").eq("id", appId).single().then((r) => read(r, "read the application"))
      .then(async (a) => read<{ timezone: string }>(await db.from("clients").select("timezone").eq("id", a.client_id).single(), "read the client")),
    db.rpc("grant_ai_drafting_scope", { p_application_id: appId }).then((r) => read(r, "read the AI rule")),
    db.rpc("grant_packet_flags", { p_application_id: appId }).then((r) => read(r, "read the packet's flags") as { retrievable_item_ids: number[]; disclosure_rule_ids: number[] }),
    sectionIds.length === 0 ? []
      : db.from("grant_knowledge_sections").select("id, item:grant_knowledge_items!grant_knowledge_sections_item_id_fkey(id, licence_expires_on)").in("id", sectionIds)
        .then((r) => read(r, "read the guidance sections")),
  ]);
  if (!current) return false;
  const today = localDate(new Date(), client.timezone);
  const now = gate[0];
  if (!now || now.rule !== p.aiUse.rule || now.scope !== p.aiUse.scope || now.rule_id !== p.aiUse.ruleId) return false;
  const inTerm = (expires: string | null) => expires === null || expires >= today;
  const fresh = new Map(sections.map((s) => [s.id, Array.isArray(s.item) ? s.item[0] : s.item]));
  if (!sectionIds.every((id) => { const k = fresh.get(id); return k && flags.retrievable_item_ids.includes(k.id) && inTerm(k.licence_expires_on); })) return false;
  return p.aiUse.disclosureText === (await disclosureJoin(db, flags.disclosure_rule_ids, today));
}

// The disclosure wording Phase 3's builder sends now (aiUse.disclosureText): each fresh rule's wording, in id order, cut to its source's
// licence on the client's day (quotedUnder), the nulls left out, joined by a blank line; null when none is left. A rule whose source the
// caller cannot read gives no wording, as there.
async function disclosureJoin(db: SupabaseClient<Database>, ruleIds: number[], today: string): Promise<string | null> {
  if (ruleIds.length === 0) return null;
  const rules = read(await db.from("grant_ai_use_rules").select("id, disclosure_text, item_id").in("id", ruleIds).order("id"), "read the AI rules");
  const items = read(await db.from("grant_knowledge_items").select(ITEM_LICENCE).in("id", [...new Set(rules.map((r) => r.item_id))]), "read the AI rules' sources");
  const worded = rules.flatMap((r) => {
    const source = items.find((k) => k.id === r.item_id);
    const text = source ? quotedUnder(r.disclosure_text, source, today) : null;
    return text === null ? [] : [text];
  });
  return worded.length === 0 ? null : worded.join("\n\n");
}
