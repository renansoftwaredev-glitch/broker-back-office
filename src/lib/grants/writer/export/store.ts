import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { bytea, putSealed, sha256Hex } from "@/lib/signing/store";
import { seal } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { newWrappedKey } from "@/lib/vault/server";

// Grant writer Phase 4 Task 22 (contract §12 C-2; spec §15.6): the client package, stored once through the vault's server-side store, the
// one signing uses for signed PDFs (src/lib/signing/store.ts): grant_export_store_begin gives a pending vault row of the workspace's company
// holding the package's wrapped key, and only for bytes of the package's own content hash; the bytes are sealed under that row and put in
// Storage; grant_export_store then marks the file stored and links it as the workspace's platform_export document, which is never read for
// facts. Phase 5 registers exactly these bytes as the version the client approves. The download (src/app/api/grants/exports/[exportId])
// serves them after their hash check (ruling T19-b). The caller (the release, Task 23) holds the service-role client. Nothing here logs a
// key, a path or the file. Not a server action: the client is handed in, never sent.

/** The vault class a client package is sealed and opened under. */
export const PACKAGE_CLASS = "grant_evidence";

const refused = (what: string, code: string | undefined) => Object.assign(new Error(`Could not ${what}`), { code });

/** Seals and stores a client package's bytes once and returns its grant document's id. Throws with the database's code when it is refused
 *  (22023: not a package, stored already, or not its bytes; GR102: test data). */
export async function storeClientPackage(admin: SupabaseClient<Database>, exportId: number, bytes: Uint8Array): Promise<number> {
  const { dataKey, wrapped, version } = await newWrappedKey();
  const { data, error } = await admin.rpc("grant_export_store_begin", {
    p_export_id: exportId, p_content_hash: sha256Hex(bytes), p_size: bytes.length, p_wrapped_key: bytea(wrapped), p_kek_version: version,
  });
  const row = data?.[0];
  if (error || !row) throw refused("begin the client package's file", error?.code);
  await putSealed(admin, row.storage_path, await seal(dataKey, bytes, documentContext(row.id, PACKAGE_CLASS)));
  const { data: id, error: storeError } = await admin.rpc("grant_export_store", { p_export_id: exportId, p_vault_document_id: row.id });
  if (storeError || id === null) throw refused("store the client package", storeError?.code);
  return id;
}
