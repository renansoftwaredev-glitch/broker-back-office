import "server-only";
import { cache } from "react";
import { createAdminSupabase } from "@/lib/supabase/admin";

// Task RXb-2 (spec rx-receptionist-spec.md §10.8, §20 item 4; Nm5): the public texting page /b/<booking slug>/texts has no user, like the
// booking page; this file reaches the service role for its one definer only, receptionist_texts_page, which takes the slug and answers the
// business's name or nothing (an unknown slug, a client in Deleted, one the receptionist never texts for). Nothing is logged but a code.
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The business a texting page is for, or null for anything else (the same "not available" page). */
export const textsPageBusiness = cache(async (slug: string): Promise<string | null> => {
  if (!SLUG.test(slug) || slug.length > 60) return null;
  const admin = createAdminSupabase();
  const { data, error } = await admin.rpc("receptionist_texts_page", { p_slug: slug });
  if (error) throw Object.assign(new Error("Could not read the texting page"), { code: error.code });
  const business = (data as { business?: unknown } | null)?.business;
  return typeof business === "string" && business.trim() !== "" ? business : null;
});
