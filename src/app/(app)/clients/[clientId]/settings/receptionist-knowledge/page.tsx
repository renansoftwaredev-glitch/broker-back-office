import { notFound } from "next/navigation";
import { type GapRow, type KnowledgeRow, KnowledgeSettings } from "@/components/receptionist/knowledge";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { aiOff } from "@/lib/automation/content";
import { getOwnAgencyClient } from "@/lib/clients/own-agency";
import { getClient, getClientPowers, parseId, row, rows } from "@/lib/data/load";
import { keptFacts } from "@/lib/receptionist/knowledge";
import { GAPS_SHOWN } from "@/lib/receptionist/knowledge-words";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Receptionist knowledge" };
// Add a page and Read again read the client's site inside their Server Action (READ_BUDGET_MS, 45 s)
export const maxDuration = 60;

// Settings → Receptionist → Knowledge (Task RXc-1; spec rx-receptionist-spec.md §8.6, §17): what the receptionist answers callers from.
// Owners and admins only; anyone else gets a 404 (the database lets staff add questions and notes, off, for the gaps of RXc-2). Read with
// the member's own session. Never for a funding, credit-repair or healthcare business (RC001: the receptionist is never theirs). Ruling EN970
// (F2-P): a funding client of Trifecta's own agency has it.
// Task RXc-2: the open knowledge gaps, most asked first, then the newest; at most GAPS_SHOWN [A], and whether there are more.
export default async function ReceptionistKnowledgePage({ params }: PageProps<"/clients/[clientId]/settings/receptionist-knowledge">) {
  const clientId = parseId((await params).clientId);
  const [client, powers] = await Promise.all([getClient(clientId), getClientPowers(clientId)]);
  if (!powers.admin) notFound();
  const supabase = await createServerSupabase();
  const [entries, gaps, hours, services, calendars, pack] = await Promise.all([
    supabase
      .from("receptionist_knowledge")
      .select("id, kind, title, question, body, source_url, refresh, status, fetched_at, failure, chars")
      .eq("client_id", clientId)
      .order("id"),
    supabase
      .from("receptionist_gaps")
      .select("id, question, source, times_asked, last_at")
      .eq("client_id", clientId)
      .eq("status", "open")
      .order("times_asked", { ascending: false })
      .order("last_at", { ascending: false })
      .order("id")
      .limit(GAPS_SHOWN + 1),
    supabase.from("client_business_hours").select("weekday, opens, closes").eq("client_id", clientId),
    supabase.from("services").select("name, duration_min").eq("client_id", clientId).eq("active", true).order("sort").order("name"),
    supabase.from("calendars").select("name, location_kind").eq("client_id", clientId).eq("active", true).order("name"),
    client.pack_key ? supabase.from("packs").select("definition").eq("key", client.pack_key).eq("version", client.pack_version ?? 0).maybeSingle() : null,
  ]);
  const flags = (pack ? (row(pack, "load the pack") as { definition: { compliance_flags?: unknown } } | null)?.definition?.compliance_flags : null) ?? [];
  const off = aiOff(client.pack_key, client.pack_key === "funding" && (await getOwnAgencyClient(clientId)));
  const unavailable = off || (Array.isArray(flags) && flags.includes("hipaa")) ? CODE_MESSAGES.RC001! : null;
  // fix round 1 (EN537, m7): the details shown are the ones the loader keeps (a name that fails a word check is left out of both)
  const facts = keptFacts({
    business: client.name,
    timeZone: client.timezone,
    funding: client.pack_key === "funding", // C600 fix 2b
    hours: rows(hours, "load the business hours"),
    services: rows(services, "load the services"),
    calendars: rows(calendars, "load the calendars"),
  });
  const open = rows(gaps, "load the questions it could not answer") as GapRow[];
  return (
    <KnowledgeSettings
      clientId={clientId}
      timeZone={client.timezone}
      unavailable={unavailable}
      entries={rows(entries, "load the knowledge base").map((e) => ({ ...e, chars: e.chars ?? 0 })) as KnowledgeRow[]}
      gaps={open.slice(0, GAPS_SHOWN)}
      moreGaps={open.length > GAPS_SHOWN}
      facts={{ hours: facts.hours, services: facts.services, calendars: facts.calendars }}
    />
  );
}
