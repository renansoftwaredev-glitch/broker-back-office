"use server";

import { z } from "zod";
import { LINK_MAX_FILE_BYTES } from "@/lib/funding/thresholds";
import { fromBase64, seal, toBase64, unseal, VaultCryptoError } from "@/lib/vault/crypto";
import { nineDigits, normalizeVaultValue, UPLOAD_TYPES, VALUE_KINDS, valueContext, VAULT_CLASSES, type ValueKind, type VaultClass } from "@/lib/vault/files";
import { newWrappedKey, objectExists, openDataKey, signedDownload, signedUpload } from "@/lib/vault/server";
import { attempt, begin, dbFailure, fail, idOnly, invalid, recordId } from "./common";
import type { ActionResult } from "./result";

// The vault's server actions (Funding Task 8, spec §6). The database checks the caller and logs every open (vault_open, Task 7); these
// add the KEK and Storage. A document is sealed in the browser with the data key issued here and goes straight to Storage; a value is
// sealed here. Every seal is bound to its row (ruling FR19): a document by documentContext(id, class), a value by valueContext(client,
// contact, kind), built from what the database returns. No value, key or plain text reaches a log or an error message.

// bytea as PostgREST takes it
const bytea = (bytes: Uint8Array) => `\\x${Buffer.from(bytes).toString("hex")}`;

// CR007 from a vault function means the vault power is missing (staff without the vault grant); the generic owners-and-admins text
// would send them to the wrong person.
const VAULT_POWER = "Only owners, admins and staff with vault access can do this.";
function vaultFailure(error: { code?: string; message?: string }, what: string, cr007 = VAULT_POWER) {
  return error.code === "CR007" ? fail(cr007) : dbFailure(error, what);
}

const CANNOT_OPEN = "Could not open this item. Please try again.";
const SAY_WHY = "Say why you are opening it";
// the database also refuses a reason text that holds an SSN or a card number: it would be stored in the access log
const NO_NUMBERS = "Leave numbers such as an SSN out of the reason.";
const MB = LINK_MAX_FILE_BYTES / (1024 * 1024);
const TYPE_WORDS = "Upload a PDF, JPEG, PNG or HEIC file";

// ---------------------------------------------------------------- uploads

const uploadSchema = z
  .object({
    client_id: recordId(),
    contact_id: recordId().nullable(),
    opportunity_id: recordId().nullable(),
    lender_id: recordId().optional(), // Task QF-2 (F4): a lender agreement uploaded on that lender's page
    class: z.enum(VAULT_CLASSES, { error: "Choose what kind of document this is" }),
    // the type the browser read from the file's first bytes (sniffType), never the file's name or the browser's guess
    mime: z.enum([...(Object.keys(UPLOAD_TYPES) as (keyof typeof UPLOAD_TYPES)[]), "text/plain"], { error: TYPE_WORDS }),
    size: z.int({ error: "Choose a file" }).min(1, "This file is empty").max(LINK_MAX_FILE_BYTES, `Files can be at most ${MB} MB`),
  })
  // FC49: a dispute letter is plain text (checked with isPlainText in the browser); nothing else is
  .refine((v) => v.mime !== "text/plain" || v.class === "dispute_letter", { path: ["mime"], message: "Plain text is only for dispute letters" })
  // grants Task 2: grant evidence is bound to its workspace's company, so only the grant workspace's own upload makes it (Task 11)
  .refine((v) => v.class !== "grant_evidence", { path: ["class"], message: "Upload grant evidence from the grant workspace's Documents tab." });

// Starts an upload: the document's row (pending) with its data key wrapped by the KEK, then a signed upload URL for its path. Returns
// the data key, which the browser seals the file with (under documentContext(id, class)) before it uploads it.
export async function beginVaultUpload(input: {
  client_id: number;
  contact_id: number | null;
  opportunity_id: number | null;
  lender_id?: number;
  class: VaultClass;
  mime: string;
  size: number;
}): Promise<ActionResult<{ id: number; path: string; uploadToken: string; key: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(uploadSchema, input);
    const { dataKey, wrapped, version } = await newWrappedKey();
    const { data: rows, error } = await supabase.rpc("vault_document_begin", {
      p_client_id: data.client_id,
      p_contact_id: data.contact_id as number, // the generated type cannot say a bigint argument may be null
      p_opportunity_id: data.opportunity_id as number,
      p_class: data.class,
      p_mime: data.mime,
      p_size: data.size,
      p_wrapped_key: bytea(wrapped),
      p_kek_version: version,
      ...(data.lender_id !== undefined && { p_lender_id: data.lender_id }),
    });
    // grants Task 11 (T11-b): the type refusal (a DOCX is a grant upload's only) in the type's words; grant evidence is refused above
    if (error?.code === "22023") throw invalid({ mime: TYPE_WORDS });
    if (error) throw vaultFailure(error, "start the upload");
    const row = rows?.[0];
    if (!row) throw fail("Could not start the upload. Please try again.");
    const { path, uploadToken } = await signedUpload(data.client_id, row.storage_path);
    return { ok: true, data: { id: row.id, path, uploadToken, key: toBase64(dataKey) } };
  });
}

// Marks an upload stored once its object is in Storage.
export async function finishVaultUpload(input: { id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idOnly, input);
    const { data: doc, error } = await supabase.from("vault_documents").select("client_id, storage_path").eq("id", data.id).eq("status", "pending").maybeSingle();
    if (error) throw vaultFailure(error, "finish the upload");
    if (!doc) throw fail("This upload was not found. Upload the file again.");
    if (!(await objectExists(doc.client_id, doc.storage_path))) throw fail("The file did not arrive. Upload it again.");
    const { error: completeError } = await supabase.rpc("vault_document_complete", { p_document_id: data.id });
    if (completeError) throw vaultFailure(completeError, "finish the upload");
    return { ok: true, data: { id: data.id } };
  });
}

// ---------------------------------------------------------------- values

const VALUE_HINTS: Record<ValueKind, string> = {
  ssn: "Enter the 9 digits of the SSN",
  itin: "Enter the 9 digits of the ITIN (it starts with 9)",
  ein: "Enter the 9 digits of the EIN",
  dob: "Enter a past date as YYYY-MM-DD",
  account_number: "Enter the account number: 4 to 17 digits",
};

const valueSchema = z.object({
  client_id: recordId(),
  contact_id: recordId().nullable(),
  kind: z.enum(VALUE_KINDS, { error: "Choose what kind of number this is" }),
  value: z.string({ error: "Enter the number" }).max(40, "Use 40 characters or fewer"),
});

// Saves a number, sealed here: the database gets the ciphertext, the wrapped key and the last four digits (the year of a date of birth).
// Replacing a stored one needs the vault power (FR20, CR007); a held one cannot change (55000).
export async function saveVaultValue(input: { client_id: number; contact_id: number | null; kind: ValueKind; value: string }): Promise<ActionResult<{ last4: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(valueSchema, input);
    const normal = normalizeVaultValue(data.kind, data.value);
    if (!normal) {
      throw invalid({ value: data.kind === "ssn" && nineDigits(data.value) ? "That is not a valid SSN. An ITIN starts with 9: choose ITIN." : VALUE_HINTS[data.kind] });
    }
    const { dataKey, wrapped, version } = await newWrappedKey();
    const ciphertext = await seal(dataKey, new TextEncoder().encode(normal.value), valueContext(data.client_id, data.contact_id, data.kind));
    const { error } = await supabase.rpc("vault_value_set", {
      p_client_id: data.client_id,
      p_contact_id: data.contact_id as number, // null: the broker's own value
      p_kind: data.kind,
      p_last4: normal.last4,
      p_ciphertext: bytea(ciphertext),
      p_wrapped_key: bytea(wrapped),
      p_kek_version: version,
    });
    if (error?.code === "VT001") throw fail(CALL_BACK_FIRST);
    if (error?.code === "VT004") throw fail("The new account number does not end in the 4 digits recorded with the call-back. Check the number with the contact, or record a new call-back.");
    if (error) throw vaultFailure(error, "save the number", REPLACE_POWER);
    return { ok: true, data: { last4: normal.last4 } };
  });
}

// C603 (EN1000 B14): a stored account number changes only after a call-back to the contact's number on file (never a number given in the
// request to change it), recorded here by the person who called; the database keeps who, when and the number, and allows one change
// within 24 hours. Fix round 1 (EN1024): only to a number on file unchanged for 30 days (VT003; fix 1b: whenever the account number was
// saved), and with the confirmed new account's last four, which the saved number must end in (VT004).
const REPLACE_POWER = "Only owners, admins and staff with vault access can replace a stored value.";
const CALL_BACK_FIRST =
  "A stored account number changes only after a call-back. Call the contact on the number on file, confirm the new account with them, press Record the call-back, then save the new number.";
const callBackSchema = z.object({
  client_id: recordId(),
  contact_id: recordId(),
  last4: z.string({ error: "Enter the last 4 digits of the new account number" }).trim().regex(/^[0-9]{4}$/, "Enter the last 4 digits of the new account number"),
});
export async function recordCallBack(input: { client_id: number; contact_id: number; last4: string }): Promise<ActionResult<{ phoneLast4: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(callBackSchema, input);
    const { data: made, error } = await supabase.rpc("vault_callback_record", { p_client_id: data.client_id, p_contact_id: data.contact_id, p_last4: data.last4 });
    if (error?.code === "VT002") {
      throw fail("This contact has no phone number on file, so no call-back can be recorded. Keep the stored account number until a change is confirmed by phone.");
    }
    if (error?.code === "VT003") {
      throw fail(
        "The phone number on file changed in the last 30 days, so it is not a known number yet. Call a number known before the change, or wait until it is 30 days old.",
      );
    }
    if (error) throw vaultFailure(error, "record the call-back", REPLACE_POWER);
    return { ok: true, data: { phoneLast4: String((made as { phone_last4?: unknown } | null)?.phone_last4 ?? "") } };
  });
}

// ---------------------------------------------------------------- opening

const openSchema = z
  .object({
    kind: z.enum(["document", "value"], { error: "Not a vault item" }),
    id: recordId(),
    reason: z.enum(["review", "submission", "client_request", "other"], { error: "Choose why you are opening it" }),
    reason_text: z.string().trim().max(200, "Use 200 characters or fewer"),
  })
  .refine((v) => v.reason !== "other" || v.reason_text !== "", { path: ["reason_text"], message: SAY_WHY });

// What vault_open returns (Task 7): a refusal, or the item's sealed parts and the fields it was sealed under.
type Opened =
  | { ok: false; code: string }
  | { ok: true; storage_path: string; wrapped_key: string; kek_version: string; class: VaultClass }
  | { ok: true; ciphertext: string; wrapped_key: string; kek_version: string; client_id: number; contact_id: number | null; kind: ValueKind };

const REFUSALS: Record<string, string> = {
  NO_ACCESS: "You cannot open this item.",
  DISPOSED: "This item was disposed of under the retention schedule.",
  PENDING: "This file has not finished uploading.",
  TOO_MANY: "Too many opens were refused this hour. Try again later.", // QF-3 SA3: past 20 refused opens in an hour, none is logged
  MALWARE: "This file did not pass the malware check, so it cannot be opened.", // grants Task 11 (T11-c): infected or scan_failed (spec §11)
};

type OpenResult = { url: string; key: string; file_name: string; class: VaultClass; mime: string } | { value: string } | { stepUp: true };

// Opens a document (a signed URL and its data key; the browser fetches and unseals it) or a value (unsealed here). The database refuses
// without the vault power, a reason or an authenticator code in this sign-in (C490: once per sign-in), and logs the attempt first. STEP_UP
// asks the browser for a code, after which it calls this again.
export async function openVaultItem(input: {
  kind: "document" | "value";
  id: number;
  reason: "review" | "submission" | "client_request" | "other";
  reason_text: string;
}): Promise<ActionResult<OpenResult>> {
  return attempt<OpenResult>(async () => {
    const { data, supabase } = await begin(openSchema, input);
    const { data: result, error } = await supabase.rpc("vault_open", { p_kind: data.kind, p_id: data.id, p_reason: data.reason, p_reason_text: data.reason_text });
    if (error) throw vaultFailure(error, "open this item");
    const opened = result as Opened;
    if (!opened.ok) {
      if (opened.code === "STEP_UP") return { ok: true, data: { stepUp: true } };
      if (opened.code === "REASON") throw invalid({ reason_text: data.reason_text ? NO_NUMBERS : SAY_WHY });
      throw fail(REFUSALS[opened.code] ?? CANNOT_OPEN);
    }

    try {
      const dataKey = await openDataKey(fromBase64(opened.wrapped_key), opened.kek_version);
      if ("ciphertext" in opened) {
        const plain = await unseal(dataKey, fromBase64(opened.ciphertext), valueContext(opened.client_id, opened.contact_id, opened.kind));
        return { ok: true, data: { value: new TextDecoder().decode(plain) } };
      }
      // the file name and the client are on the row, which the caller can read now that the database let them open it
      const { data: doc, error: docError } = await supabase.from("vault_documents").select("client_id, file_name, mime").eq("id", data.id).maybeSingle();
      if (docError) throw vaultFailure(docError, "open this item");
      if (!doc) throw fail(REFUSALS.NO_ACCESS!);
      const url = await signedDownload(doc.client_id, opened.storage_path);
      return { ok: true, data: { url, key: toBase64(dataKey), file_name: doc.file_name, class: opened.class, mime: doc.mime } };
    } catch (caught) {
      // a wrapped key or value that does not open: tampered with, moved to another row, or the wrong KEK
      if (!(caught instanceof VaultCryptoError)) throw caught;
      console.error("vault item did not decrypt", { kind: data.kind, id: data.id });
      throw fail(CANNOT_OPEN);
    }
  });
}

// fix wave B (carry, Task 11; spec §11 "wherever it appears"): the malware check of each listed document, for the vault's lists, the packs and
// the contract file views (grant_scan_statuses: grant_scan_status for many, in one call). Documents no grant workspace links are left out.
const idsOnly = z.object({ ids: z.array(recordId()).max(500) });
export async function documentScanStatuses(input: { ids: number[] }): Promise<ActionResult<{ scans: Record<number, string> }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idsOnly, input);
    if (data.ids.length === 0) return { ok: true, data: { scans: {} } };
    const { data: found, error } = await supabase.rpc("grant_scan_statuses", { p_document_ids: data.ids });
    if (error) throw vaultFailure(error, "check these files");
    return { ok: true, data: { scans: Object.fromEntries((found ?? []).map((r) => [r.document_id, r.scan_status])) } };
  });
}

// grants Task 11 (T11-c, spec §11): what the open dialog warns with before a document opens: the worst malware check of its grant links
// (grant_scan_status: unscanned, clean, infected or scan_failed), null for a document no grant workspace links (a loan document, unchanged).
export async function documentScanStatus(input: { id: number }): Promise<ActionResult<{ scan: string | null }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idOnly, input);
    const { data: scan, error } = await supabase.rpc("grant_scan_status", { p_document_id: data.id });
    if (error) throw vaultFailure(error, "check this file");
    return { ok: true, data: { scan: scan ?? null } };
  });
}
