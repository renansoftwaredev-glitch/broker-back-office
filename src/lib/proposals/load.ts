import { dbFailure, type Supabase } from "@/lib/actions/common";
import { isInternalPack, roiSchema } from "@/lib/packs/schema";
import type { RoiPack } from "./draft";
import { offerSchema, type AgencyOffer } from "./offer";

// Stored JSON is never trusted: each value is parsed on read, and one that fails is treated as missing.

// The newest version of every pack, kept when its ROI block passes. ai-agency is our own pack, never a prospect's industry, and an
// internal pack (FR33: funding, credit-repair) is only for Trifecta's own businesses.
export async function loadRoiPacks(supabase: Supabase): Promise<RoiPack[]> {
  const { data, error } = await supabase.from("packs").select("key, name, version, definition");
  if (error) throw dbFailure(error, "load the industry packs");
  const newest = new Map<string, NonNullable<typeof data>[number]>();
  for (const row of data ?? []) if ((newest.get(row.key)?.version ?? 0) < row.version) newest.set(row.key, row);
  return [...newest.values()].flatMap(({ key, name, version, definition }) => {
    const roi = roiSchema.safeParse((definition as { roi?: unknown } | null)?.roi);
    return key !== "ai-agency" && !isInternalPack(definition) && roi.success ? [{ key, name, version, roi: roi.data }] : [];
  });
}

// What every page says when the saved plans and prices do not read (the defaults are used instead).
export const UNREADABLE_OFFER = "Your saved plans could not be read, so the defaults are shown.";

// The agency's plans and prices; null when it has none yet or the stored row does not pass. `unreadable` tells the second case apart, so
// the Plans and prices page can say why it shows the defaults.
export async function loadOfferState(supabase: Supabase, agencyId: number): Promise<{ offer: AgencyOffer | null; unreadable: boolean }> {
  const { data, error } = await supabase.from("agency_offer").select("plans, guarantee, terms, annual_discount_bp, faq, addons").eq("agency_id", agencyId).maybeSingle();
  if (error) throw dbFailure(error, "load the plans and prices");
  const offer = offerSchema.safeParse(data);
  return offer.success ? { offer: offer.data, unreadable: false } : { offer: null, unreadable: data !== null };
}

export const loadOffer = async (supabase: Supabase, agencyId: number): Promise<AgencyOffer | null> => (await loadOfferState(supabase, agencyId)).offer;
