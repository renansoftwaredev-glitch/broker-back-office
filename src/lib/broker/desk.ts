import "server-only";
import { isFundingPack } from "@/lib/funding/authorizations";
import { createServerSupabase } from "@/lib/supabase/server";

/**
 * Broker P0 (spec §5.2): where a signed-in member lands. A broker copy holds one agency and one funding client, so this is the funding desk
 * of the lowest-id funding client the member reaches (row-level security), not deleted; setup (/clients/new) when there is none yet. A
 * failed read throws, so the page shows its error rather than sending anyone to setup by mistake.
 */
export async function getDeskPath(): Promise<string> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.from("clients").select("id, pack_key").is("deleted_at", null).order("id");
  if (error) throw Object.assign(new Error(`could not find the funding desk (${error.code})`), { code: error.code });
  const desk = (data ?? []).find((client) => isFundingPack(client.pack_key));
  return desk ? `/clients/${desk.id}/funding` : "/clients/new";
}
