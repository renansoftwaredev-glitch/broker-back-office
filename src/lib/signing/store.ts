import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { fromBase64, seal, unseal } from "@/lib/vault/crypto";
import { documentContext, type VaultClass } from "@/lib/vault/files";
import { checkPath, newWrappedKey, openDataKey } from "@/lib/vault/server";

// Contracts in the vault, read and written on the server (Task 84a): the sealed file comes from Storage with the service role, only after
// signing_document_key has checked the read and logged it (C1). Nothing here logs a key, a path or the file.

export const sha256Hex = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
export const bytea = (hexOrBytes: string | Uint8Array) =>
  `\\x${typeof hexOrBytes === "string" ? hexOrBytes : Buffer.from(hexOrBytes).toString("hex")}`;

const failure = (what: string, code: string | undefined) => Object.assign(new Error(`Could not ${what}`), { code });

/** A contract's plain bytes. `actor` is the member reading it (null: the signer link). SG002 (as the error's code) when it may not be read. */
export async function readSealed(db: ScopedDb, admin: SupabaseClient<Database>, docId: number, actor: string | null): Promise<Uint8Array> {
  const { data, error } = await db.rpc("signing_document_key", { p_document_id: docId, p_actor: actor as string });
  if (error) throw failure("read a contract's key", error.code);
  const key = (data as SealedKey[] | null)?.[0];
  if (!key) throw failure("read a contract's key", "SG002");
  return openSealed(admin, key, docId);
}

type SealedKey = { storage_path: string; wrapped_key: string; kek_version: string };

/** A contract's plain bytes from the key a check already gave out (signing_document_key, or vault_open for the staff download, Task 84b).
 *  `cls`: the class it was sealed under (grant writer Task 22: a client package is grant_evidence). */
export async function openSealed(admin: SupabaseClient<Database>, key: SealedKey, docId: number, cls: VaultClass = "contract"): Promise<Uint8Array> {
  const clientId = Number(key.storage_path.split("/")[0]);
  checkPath(clientId, key.storage_path);
  const { data: blob, error: downloadError } = await admin.storage.from("vault").download(key.storage_path);
  if (downloadError || !blob) throw failure("download a contract", "STORAGE");
  const dataKey = await openDataKey(fromBase64(key.wrapped_key), key.kek_version);
  return unseal(dataKey, new Uint8Array(await blob.arrayBuffer()), documentContext(docId, cls));
}

/** Stores the signed copy for the signer: a pending contract (signing_document_begin), sealed under its own row, put in Storage. */
export async function storeSigned(db: ScopedDb, admin: SupabaseClient<Database>, signer: Holder, bytes: Uint8Array): Promise<{ id: number; sha256: string }> {
  return { id: await storeFile(db, admin, signer, bytes, "application/pdf"), sha256: sha256Hex(bytes) };
}

// The signer and the link they act through (Task 87 fix round 1, C1: signing_document_begin checks it under the row lock).
type Holder = { signerId: number; hash: string };

/** Keeps a signer's drawn signature (Task 85a, C3): the PNG as a pending contract image, sealed and stored the same way. Its id. */
export function storeSignature(db: ScopedDb, admin: SupabaseClient<Database>, signer: Holder, png: Uint8Array): Promise<number> {
  return storeFile(db, admin, signer, png, "image/png");
}

async function storeFile(db: ScopedDb, admin: SupabaseClient<Database>, signer: Holder, bytes: Uint8Array, mime: "application/pdf" | "image/png"): Promise<number> {
  const { dataKey, wrapped, version } = await newWrappedKey();
  const { data, error } = await db.rpc("signing_document_begin", { p_signer_id: signer.signerId, p_token_hash: signer.hash, p_size: bytes.length, p_wrapped_key: bytea(wrapped), p_kek_version: version, p_mime: mime });
  const row = data?.[0];
  if (error || !row) throw failure("start a signed file", error?.code);
  await putSealed(admin, row.storage_path, await seal(dataKey, bytes, documentContext(row.id, "contract")));
  return row.id;
}

/** Removes files of a signing that did not complete (the signed copy, a drawing): their pending rows (the keys go with them) and objects. */
export async function removeSigned(db: ScopedDb, admin: SupabaseClient<Database>, ...docIds: (number | undefined)[]): Promise<void> {
  const ids = docIds.filter((id): id is number => id !== undefined);
  if (ids.length === 0) return;
  const { data, error } = await db.delete("vault_documents").in("id", ids).eq("status", "pending").eq("source", "signing").select("storage_path");
  if (error) throw failure("remove an unused signed copy", error.code);
  const paths = ((data ?? []) as { storage_path: string }[]).map((d) => d.storage_path);
  for (const path of paths) checkPath(Number(path.split("/")[0]), path);
  if (paths.length > 0) await admin.storage.from("vault").remove(paths);
}

/**
 * Removes a contract file the server stored for a template save that was then refused (Task 88 fix round 1, I3): its row (its key goes with
 * it) and its object, so it is never offered as a saved contract. A failure here is logged by code and never hides the refusal itself.
 */
export async function removeStored(db: ScopedDb, admin: SupabaseClient<Database>, docId: number): Promise<void> {
  try {
    const { data, error } = await db.delete("vault_documents").eq("id", docId).eq("source", "staff").eq("class", "contract").select("storage_path");
    if (error) throw failure("remove an unused contract", error.code);
    const paths = ((data ?? []) as { storage_path: string }[]).map((d) => d.storage_path);
    for (const path of paths) checkPath(Number(path.split("/")[0]), path);
    if (paths.length > 0) await admin.storage.from("vault").remove(paths);
  } catch (caught) {
    console.error("unused contract not removed", { code: (caught as { code?: unknown }).code ?? "UNKNOWN", docId });
  }
}

/** Puts a sealed file at its vault path (the path's client folder is checked first). */
export async function putSealed(admin: SupabaseClient<Database>, path: string, sealed: Uint8Array) {
  checkPath(Number(path.split("/")[0]), path);
  const { error } = await admin.storage.from("vault").upload(path, sealed, { contentType: "application/octet-stream", upsert: false });
  if (error) throw failure("store a contract", "STORAGE");
}
