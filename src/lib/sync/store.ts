import type { PreparedRow } from "@/lib/contacts/prepare-import";
import type { Json, Tables, TablesInsert } from "@/lib/database.types";
import { RecordError } from "./export-common";
import type { ScopedDb, ScopedTable } from "./scoped-db";

// What a sync job reads and writes in our own database. The export and the import get it through this interface,
// so their tests can use an in-memory store, and the real one is tied to one client by scopedDb.

/**
 * What sync_map.record_type holds. A "contact_alias" is a GHL contact the import merged into a local contact that another GHL contact
 * is mapped to: its local_id is that local contact. Only the import reads and writes them; the export ignores them.
 */
export type RecordType = "field" | "pipeline" | "stage" | "contact" | "contact_alias" | "opportunity" | "task" | "note";

/** What `page` can walk. "notes" are the activities of type note. */
export type PageTable = "field_definitions" | "pipelines" | "contacts" | "opportunities" | "tasks" | "notes";
type PageRows = {
  field_definitions: Tables<"field_definitions">;
  pipelines: Tables<"pipelines">;
  contacts: Tables<"contacts">;
  opportunities: Tables<"opportunities">;
  tasks: Tables<"tasks">;
  notes: Tables<"activities">;
};
export type PageRow<T extends PageTable> = PageRows[T];
export type StageRow = Tables<"pipeline_stages">;

// What the import writes. A row to insert is the table's insert type without client_id (the store sets it).
type New<T extends ScopedTable> = Omit<TablesInsert<T>, "client_id">;
export type NewField = Omit<New<"field_definitions">, "object" | "options"> & { object: "contact" | "opportunity"; options: string[] | null };
export type NewConsent = { contact_id: number; channel: "sms" | "email" | "voice"; purpose: "marketing" | "transactional"; status: "granted" | "revoked"; source: string };
/** The deal columns sync_import_opportunity copies (any other key would be dropped without a word, so none is allowed). */
export type NewOpportunity = Pick<New<"opportunities">, "pipeline_id" | "stage_id" | "contact_id" | "name" | "value_cents" | "status" | "closed_at">;
/** The task columns sync_import_task copies. */
export type NewTask = Pick<New<"tasks">, "contact_id" | "title" | "due_at" | "done_at">;
/** The columns of a contact that an import changes. */
export type ContactChanges = Partial<Pick<Tables<"contacts">, "first_name" | "last_name" | "email" | "phone" | "source" | "tags" | "custom">>;

export interface SyncStore {
  /** Up to `limit` rows with an id above `afterId` (all rows when null), by id. */
  page<T extends PageTable>(table: T, afterId: number | null, limit: number): Promise<PageRow<T>[]>;
  /** The stages of a pipeline, by position. */
  stagesFor(pipelineId: number): Promise<StageRow[]>;
  /** Company names by id (a company that does not exist is left out). */
  companyNames(ids: number[]): Promise<Map<number, string>>;
  /** The GHL id a record was exported to, or null. */
  getGhlId(type: RecordType, localId: number): Promise<string | null>;
  /** The local record a GHL id belongs to, or null. */
  getLocalId(type: RecordType, ghlId: string): Promise<number | null>;
  /** Remembers that a local record is a GHL record. Replaces an earlier GHL id of the same local record. */
  setMap(type: RecordType, localId: number, ghlId: string): Promise<void>;
  /** Forgets the GHL id of a local record (it was deleted in GHL), so the next run treats it as new. */
  clearMap(type: RecordType, localId: number): Promise<void>;
  /** The lowest id of another contact of this client with the same email (ignoring case) or the same phone, or null. */
  findSharedContact(contactId: number, email: string | null, phone: string | null): Promise<number | null>;
  /** Reports a record that could not be synced, on the job's error list. `message` must hold no token and no contact data. */
  logError(type: RecordType, recordId: string, message: string): Promise<void>;

  // ---- the import's writes. Each insert returns the new row's id.
  /**
   * Puts rows through import_contacts in its fill-only mode: dedupe by email, then phone; a matched contact keeps everything it has
   * (scalars and custom keys) and only gains what it lacks; a row with `missing_required` that would create a contact is not
   * created. One result per row, in order: `contactId` is null for a row that was not created; `tagsDropped` is how many of the
   * row's new tags did not fit in the contact's 50.
   */
  importContacts(rows: PreparedRow[]): Promise<{ contactId: number | null; created: boolean; tagsDropped: number }[]>;
  /** One contact of this client, or null. */
  getContact(id: number): Promise<Tables<"contacts"> | null>;
  updateContact(id: number, changes: ContactChanges): Promise<void>;
  insertFieldDefinition(field: NewField): Promise<number>;
  insertPipeline(pipeline: New<"pipelines">): Promise<number>;
  insertStage(stage: New<"pipeline_stages">): Promise<number>;
  insertOpportunity(opportunity: NewOpportunity): Promise<number>;
  insertTask(task: NewTask): Promise<number>;
  /** A note is an activity of type note; `created_at` (when known) keeps the note's own date. */
  insertNote(note: { contact_id: number; text: string; created_at: string | null }): Promise<number>;
  /** Adds a consent row, unless the newest row of that contact, channel and purpose already has this status. True when a row was added. */
  recordConsent(consent: NewConsent): Promise<boolean>;
  /** Turns the contact's Do not disturb on for these channels as the import's (Task 28b); a switch already on keeps where it came from. */
  turnOnDnd(contactId: number, channels: NewConsent["channel"][]): Promise<void>;
}

// A database error carries its message, which can quote the row it failed on (an email address): only the code is kept.
// CR020 (a Social Security or card number the import did not take out), CR021 (a change to figures the client attested, Funding
// Task 10), CF001 (a custom value past the database's bound, C576) and CR024 (a won deal in a funding client's funding pipeline, final
// review I2) are that one record's problem: a RecordError fails the record and the run goes on; any other error fails the batch.
const failed = (what: string, error: { code?: string }) => {
  const message = `Could not ${what} (database error ${error.code ?? "unknown"})`;
  if (error.code === "CR024") return new RecordError(`${message}. Funding deals close with Mark funded in the CRM.`);
  return error.code === "CR020" || error.code === "CR021" || error.code === "CF001" ? new RecordError(message) : new Error(message);
};

// The id of the row an insert returned.
function savedId(result: { data: unknown; error: { code?: string } | null }, what: string): number {
  if (result.error) throw failed(`save ${what}`, result.error);
  return (result.data as { id: number }).id;
}

export function createSyncStore(db: ScopedDb, jobId: number): SyncStore {
  return {
    async page(table, afterId, limit) {
      let query = db.select(table === "notes" ? "activities" : table, "*");
      if (table === "notes") query = query.eq("type", "note");
      if (afterId !== null) query = query.gt("id", afterId);
      const { data, error } = await query.order("id", { ascending: true }).limit(limit);
      if (error) throw failed(`read ${table}`, error);
      return (data ?? []) as PageRow<typeof table>[];
    },

    async stagesFor(pipelineId) {
      const { data, error } = await db.select("pipeline_stages", "*").eq("pipeline_id", pipelineId).order("position").order("id");
      if (error) throw failed("read the pipeline stages", error);
      return (data ?? []) as StageRow[];
    },

    async companyNames(ids) {
      if (ids.length === 0) return new Map();
      const { data, error } = await db.select("companies", "id, name").in("id", ids);
      if (error) throw failed("read companies", error);
      return new Map((data ?? []).map((row: { id: number; name: string }) => [row.id, row.name] as const));
    },

    async getGhlId(type, localId) {
      const { data, error } = await db.select("sync_map", "ghl_id").eq("record_type", type).eq("local_id", localId).maybeSingle();
      if (error) throw failed("read the sync map", error);
      return (data?.ghl_id as string | undefined) ?? null;
    },

    async getLocalId(type, ghlId) {
      const { data, error } = await db.select("sync_map", "local_id").eq("record_type", type).eq("ghl_id", ghlId).maybeSingle();
      if (error) throw failed("read the sync map", error);
      return (data?.local_id as number | undefined) ?? null;
    },

    async setMap(type, localId, ghlId) {
      const { error } = await db.upsert("sync_map", { record_type: type, local_id: localId, ghl_id: ghlId }, { onConflict: "client_id,record_type,local_id" });
      if (error) throw failed("save the sync map", error);
    },

    async clearMap(type, localId) {
      const { error } = await db.delete("sync_map").eq("record_type", type).eq("local_id", localId);
      if (error) throw failed("clear the sync map", error);
    },

    async findSharedContact(contactId, email, phone) {
      // find_shared_contact compares email_key (stored lower(email)) and phone exactly, through their indexes (migrations find_shared_contact, perf_contacts_email_key).
      const { data, error } = await db.rpc("find_shared_contact", { p_exclude: contactId, p_email: email ?? undefined, p_phone: phone ?? undefined });
      if (error) throw failed("look for a contact with the same email or phone", error);
      return data ?? null;
    },

    async logError(type, recordId, message) {
      const { error } = await db.insert("sync_errors", { job_id: jobId, record_type: type, record_id: recordId, message });
      if (error) throw failed("save a sync error", error);
    },

    async importContacts(rows) {
      const { data, error } = await db.rpc("import_contacts", { p_rows: rows as unknown as Json, p_fill_only: true });
      if (error) throw failed("import contacts", error);
      return [...(data ?? [])].sort((a, b) => a.idx - b.idx).map((r) => ({ contactId: r.contact_id as number | null, created: r.created, tagsDropped: r.tags_dropped }));
    },

    async getContact(id) {
      const { data, error } = await db.select("contacts", "*").eq("id", id).maybeSingle();
      if (error) throw failed("read a contact", error);
      return (data as Tables<"contacts"> | null) ?? null;
    },

    // The deal, task and contact writes go through functions that keep them from starting automations (engine Task 6, EN35), as
    // import_contacts does.
    async updateContact(id, changes) {
      const { error } = await db.rpc("sync_update_contact", { p_contact_id: id, p_changes: changes as unknown as Json });
      if (error) throw failed("update a contact", error);
    },

    async insertFieldDefinition(field) {
      return savedId(await db.insert("field_definitions", field).select("id").single(), "a field");
    },
    async insertPipeline(pipeline) {
      return savedId(await db.insert("pipelines", pipeline).select("id").single(), "a pipeline");
    },
    async insertStage(stage) {
      return savedId(await db.insert("pipeline_stages", stage).select("id").single(), "a pipeline stage");
    },
    async insertOpportunity(opportunity) {
      const { data, error } = await db.rpc("sync_import_opportunity", { p_row: opportunity as unknown as Json });
      return savedId({ data: { id: data }, error }, "a deal");
    },
    async insertTask(task) {
      const { data, error } = await db.rpc("sync_import_task", { p_row: task as unknown as Json });
      return savedId({ data: { id: data }, error }, "a task");
    },
    async insertNote({ contact_id, text, created_at }) {
      const row = { contact_id, type: "note", body: { text }, ...(created_at ? { created_at } : {}) };
      return savedId(await db.insert("activities", row).select("id").single(), "a note");
    },

    async recordConsent(consent) {
      const { data, error } = await db
        .select("consents", "status")
        .eq("contact_id", consent.contact_id)
        .eq("channel", consent.channel)
        .eq("purpose", consent.purpose)
        .order("captured_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw failed("read the consents", error);
      if (data?.status === consent.status) return false; // the newest row already says it: nothing to add
      const { error: insertError } = await db.insert("consents", consent);
      if (insertError) throw failed("save a consent", insertError);
      return true;
    },

    async turnOnDnd(contactId, channels) {
      const { error } = await db.rpc("contact_dnd_auto", { p_contact_id: contactId, p_channels: channels, p_on: true, p_source: "ghl" });
      if (error) throw failed("turn on do not disturb", error);
    },
  };
}
