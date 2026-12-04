import "server-only";
import { cache } from "react";
import { createAnonSupabase } from "@/lib/supabase/anon";

// Broker P0 Task 9: the broker's own name, logo and support contacts, one per copy (public.platform_brand). Every page reads it, the
// sign-in page included, so it goes through the anon client and never fails a page: an unset name or a failed read is the fallback.
export type Brand = { name: string; logoUrl: string | null; supportEmail: string | null; supportPhone: string | null };

export const BRAND_FALLBACK: Brand = { name: "Funding desk", logoUrl: null, supportEmail: null, supportPhone: null };

export const getBrand = cache(async (): Promise<Brand> => {
  let read;
  try {
    read = await createAnonSupabase().rpc("platform_brand");
  } catch (caught) {
    // no Supabase address (a script or a test without one): the fallback, never a thrown page
    console.error("brand not read", { message: caught instanceof Error ? caught.message : "UNEXPECTED" });
    return BRAND_FALLBACK;
  }
  const { data, error } = read;
  if (error) {
    console.error("brand not read", { code: error.code });
    return BRAND_FALLBACK;
  }
  const row = data?.[0];
  if (!row) return BRAND_FALLBACK;
  return { name: row.name ?? BRAND_FALLBACK.name, logoUrl: row.logo_url ?? null, supportEmail: row.support_email ?? null, supportPhone: row.support_phone ?? null };
});
