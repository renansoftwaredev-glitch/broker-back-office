import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

// Spec D5-6: a version's fingerprint is the SHA-256 of the stored (sealed) vault object, so no plaintext is read and no vault access reason
// is needed. A stored object is never overwritten, so the hash pins the exact file. The object is held in memory only while it is hashed.
// The caller passes the service-role client and a path it checked against the client (checkPath). Throws when the object cannot be read
// (missing, or Storage unreachable); the error carries no path.
export async function fingerprintStoredObject(admin: SupabaseClient<Database>, storagePath: string): Promise<{ sha256: string; bytes: number }> {
  const { data, error } = await admin.storage.from("vault").download(storagePath);
  if (error || !data) throw new Error("The stored file could not be read");
  const bytes = new Uint8Array(await data.arrayBuffer());
  return { sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length };
}
