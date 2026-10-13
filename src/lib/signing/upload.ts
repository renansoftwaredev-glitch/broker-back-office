import { beginVaultUpload, finishVaultUpload } from "@/lib/actions/vault";
import { loadBrowserSupabase, OFFLINE_MESSAGE } from "@/lib/supabase/lazy-browser";
import { fromBase64, seal } from "@/lib/vault/crypto";
import { documentContext, sniffType } from "@/lib/vault/files";

// A PDF chosen in the browser, into the vault as a contract (the vault's own upload: sealed here under its row's key, then stored), for the
// send form (Task 84b) and the template editor (Task 85b). Used by client components only.

export const MAX_CONTRACT_BYTES = 10 * 1024 * 1024; // the signing PDF limit (MAX_PDF_BYTES in src/lib/signing/pdf.ts)

/** The new contract's id, or what went wrong in words (`file`: about the file itself). `say` reports progress for a live region. */
export async function uploadContract(
  file: File,
  where: { clientId: number; contactId: number | null; opportunityId: number | null },
  say: (status: string) => void,
): Promise<{ id: number } | { error: string; file?: true }> {
  if (file.size === 0) return { error: "This file is empty", file: true };
  if (file.size > MAX_CONTRACT_BYTES) return { error: "Use a PDF of 10 MB or less", file: true };
  if (sniffType(new Uint8Array(await file.slice(0, 16).arrayBuffer())) !== "application/pdf") return { error: "Choose a PDF file", file: true };
  say("Encrypting the file…");
  const begun = await beginVaultUpload({ client_id: where.clientId, contact_id: where.contactId, opportunity_id: where.opportunityId, class: "contract", mime: "application/pdf", size: file.size });
  if (!begun.ok) return { error: begun.error };
  const { id, path, uploadToken, key } = begun.data;
  const sealed = await seal(fromBase64(key), new Uint8Array(await file.arrayBuffer()), documentContext(id, "contract"));
  say("Uploading…");
  const createBrowserSupabase = await loadBrowserSupabase();
  if (!createBrowserSupabase) return { error: OFFLINE_MESSAGE };
  const sent = await createBrowserSupabase().storage.from("vault").uploadToSignedUrl(path, uploadToken, sealed, { contentType: "application/octet-stream", cacheControl: "0" });
  if (sent.error) return { error: "Could not upload the file. Try again." };
  const finished = await finishVaultUpload({ id });
  if (!finished.ok) return { error: finished.error };
  return { id };
}
