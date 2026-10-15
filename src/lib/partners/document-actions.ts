"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { tokenHash } from "@/lib/proposals/token";
import { bytea } from "@/lib/signing/store";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { seal } from "@/lib/vault/crypto";
import { nineDigits, normalizeVaultValue, valueContext } from "@/lib/vault/files";
import { newWrappedKey } from "@/lib/vault/server";
import { csrfMatches, partnerPath, SESSION_COOKIE } from "./auth";
import { partnerDocuments, portalTry } from "./documents-portal";
import { appOrigin, programByCode } from "./portal";

// The W-9's taxpayer ID from the partner portal (Task 94c; spec §10). A server action, so it works without JavaScript. The number is sealed
// here, under the vault's value context (client, contact, kind), and only the sealed bytes, the wrapped key and the last 4 go to the
// database (partner_tin_save, the session's own partner only). It is never logged, never put in the answer (a refused number is not shown
// back), and never in a URL. Every post needs the app's Origin and the session's CSRF token.

// kind: the choice made, kept for the next try (never the number)
export type TinState = { error?: string; field?: "tin_kind" | "tin"; kind?: "ssn" | "ein" };

const REFUSED: TinState = { error: "This page could not save your taxpayer ID. Reload it and try again." };

export async function saveTaxpayerId(code: string, _previous: TinState, form: FormData): Promise<TinState> {
  const origin = (await headers()).get("origin") === appOrigin();
  const sessionToken = (await cookies()).get(SESSION_COOKIE)?.value ?? "";
  if (!origin || !csrfMatches(sessionToken, form.get("csrf"))) return REFUSED;
  const program = await programByCode(code);
  if (!program) return REFUSED;
  // Task 92 C43: every post counts, with the Sign posts: 10 per session in 15 minutes
  if ((await portalTry(code, sessionToken)) === false) return { error: "Too many tries. Wait 15 minutes and try again." };
  const kind = form.get("tin_kind");
  if (kind !== "ssn" && kind !== "ein") return { error: "Choose whether it is an SSN or an EIN.", field: "tin_kind" };
  const normal = normalizeVaultValue(kind, String(form.get("tin") ?? "").slice(0, 40));
  if (!normal) {
    const shape = kind === "ssn" && nineDigits(String(form.get("tin") ?? "").slice(0, 40));
    return { error: shape ? "That is not a valid SSN. Check the number." : "Enter the 9 digits of the number.", field: "tin", kind };
  }
  const docs = await partnerDocuments(code, sessionToken);
  if (!docs || docs.contact_id === null) return REFUSED;

  const { dataKey, wrapped, version } = await newWrappedKey();
  const sealed = await seal(dataKey, new TextEncoder().encode(normal.value), valueContext(docs.client_id, docs.contact_id, kind));
  const { data, error } = await createAdminSupabase().rpc("partner_tin_save", {
    p_code: code,
    p_session_hash: tokenHash(sessionToken),
    p_contact_id: docs.contact_id,
    p_kind: kind,
    p_last4: normal.last4,
    p_ciphertext: bytea(sealed),
    p_wrapped_key: bytea(wrapped),
    p_kek_version: version,
  });
  if (error) {
    console.error("partner portal: a taxpayer ID was not saved", { code: error.code });
    return { error: "Your taxpayer ID could not be saved. Please try again.", kind };
  }
  // fix round 1 (I1): with none given yet, on_file means the file holds another number of this kind (the same one is linked as theirs)
  if (data === "on_file") {
    return docs.tin === null
      ? { error: `A different ${kind === "ssn" ? "SSN" : "EIN"} is on file for you. To change it, contact ${program.name}.` }
      : { error: `A taxpayer ID is already on file. To change it, contact ${program.name}.` };
  }
  if (data !== "saved") return REFUSED;
  redirect(partnerPath(code, "/documents?saved=1"));
}
