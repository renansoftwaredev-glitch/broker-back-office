import type { Tables } from "@/lib/database.types";
import type { ScopedDb } from "./scoped-db";

// What a sync job reads and writes in our own database. The export and the import (Task 16) get it through this interface,
// so their tests can use an in-memory store, and the real one is tied to one client by scopedDb.
// ponytail: only what the export needs is here. The import's methods (importContacts, upsertFieldDefinition, insertPipeline,
// insertStage, insertOpportunity, insertTask, insertNote, recordConsent) come with Task 16, which knows what it needs;
// importContacts calls the import_contacts function, and scopedDb has no rpc yet.

/** What sync_map.record_type holds. */
export type RecordType = "field" | "pipeline" | "stage" | "contact" | "opportunity" | "task" | "note";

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
}

// A database error carries its message, which can quote the row it failed on (an email address): only the code is kept.
const failed = (what: string, error: { code?: string }) => new Error(`Could not ${what} (database error ${error.code ?? "unknown"})`);

// ilike pattern that matches this text (and, at worst, a few look-alikes that the caller filters out): % and _ are wildcards,
// a backslash escapes, and PostgREST reads * as a wildcard too, which becomes a one-character wildcard here.
const likeLiteral = (text: string) => text.replace(/[\\%_]/g, "\\$&").replaceAll("*", "_");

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
      const wanted = email?.trim().toLowerCase() || null;
      const ids: number[] = [];
      if (wanted) {
        // The database narrows by pattern (it cannot compare lower(email) through the API); the exact comparison is done here.
        const { data, error } = await db.select("contacts", "id, email").neq("id", contactId).ilike("email", likeLiteral(wanted)).order("id").limit(50);
        if (error) throw failed("read contacts", error);
        for (const row of (data ?? []) as { id: number; email: string | null }[]) if (row.email?.trim().toLowerCase() === wanted) ids.push(row.id);
      }
      if (phone) {
        const { data, error } = await db.select("contacts", "id").neq("id", contactId).eq("phone", phone).order("id").limit(1);
        if (error) throw failed("read contacts", error);
        for (const row of (data ?? []) as { id: number }[]) ids.push(row.id);
      }
      return ids.length > 0 ? Math.min(...ids) : null;
    },

    async logError(type, recordId, message) {
      const { error } = await db.insert("sync_errors", { job_id: jobId, record_type: type, record_id: recordId, message });
      if (error) throw failed("save a sync error", error);
    },
  };
}
