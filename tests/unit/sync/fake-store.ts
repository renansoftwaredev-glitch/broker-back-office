// An in-memory SyncStore for the sync tests: the local rows a test seeds, the sync_map and the sync_errors.
// It is as strict as the database where that matters: sync_map refuses a GHL id that already belongs to another record.
import { MAX_TAGS, type PreparedRow } from "@/lib/contacts/prepare-import";
import type { Tables } from "@/lib/database.types";
import type { ContactChanges, NewConsent, NewField, PageRow, PageTable, RecordType, StageRow, SyncStore } from "@/lib/sync/store";

const STAMP = "2026-10-07T00:00:00+00:00";
const base = { client_id: 1, created_at: STAMP, updated_at: STAMP };

export const fieldDef = (o: Pick<Tables<"field_definitions">, "id" | "key" | "label" | "type"> & Partial<Tables<"field_definitions">>): Tables<"field_definitions"> =>
  ({ ...base, object: "contact", options: null, required: false, position: 0, ...o });
export const company = (o: Pick<Tables<"companies">, "id" | "name">): Tables<"companies"> => ({ ...base, domain: null, custom: {}, ...o });
export const contact = (o: Pick<Tables<"contacts">, "id"> & Partial<Tables<"contacts">>): Tables<"contacts"> =>
  ({ ...base, location_id: null, company_id: null, first_name: null, last_name: null, email: null, phone: null, source: null, owner_user_id: null, tags: [], custom: {}, imported_at: null, timezone: null, ...o });
export const pipeline = (o: Pick<Tables<"pipelines">, "id" | "name">): Tables<"pipelines"> => ({ ...base, key: o.name.toLowerCase(), position: 0, ...o });
export const stage = (o: Pick<Tables<"pipeline_stages">, "id" | "pipeline_id" | "name"> & Partial<Tables<"pipeline_stages">>): StageRow =>
  ({ ...base, key: o.name.toLowerCase(), position: 0, kind: "open", checklist: null, ...o });
export const opportunity = (
  o: Pick<Tables<"opportunities">, "id" | "pipeline_id" | "stage_id" | "name"> & Partial<Tables<"opportunities">>,
): Tables<"opportunities"> =>
  ({ ...base, location_id: null, contact_id: null, company_id: null, value_cents: 0, status: "open", owner_user_id: null, custom: {}, closed_at: null, stage_entered_at: STAMP, ...o });
export const task = (o: Pick<Tables<"tasks">, "id" | "title"> & Partial<Tables<"tasks">>): Tables<"tasks"> =>
  ({ ...base, contact_id: null, opportunity_id: null, due_at: null, assignee_user_id: null, done_at: null, checklist_stage_id: null, checklist_item: null, engine_key: null, ...o });
export const note = (o: Pick<Tables<"activities">, "id"> & { text: string } & Partial<Tables<"activities">>): Tables<"activities"> => {
  const { text, ...rest } = o;
  return { ...base, contact_id: null, opportunity_id: null, type: "note", body: { text }, actor_user_id: null, ...rest };
};

export class FakeStore implements SyncStore {
  fieldDefs: Tables<"field_definitions">[] = [];
  companies: Tables<"companies">[] = [];
  pipelines: Tables<"pipelines">[] = [];
  stages: StageRow[] = [];
  contacts: Tables<"contacts">[] = [];
  opportunities: Tables<"opportunities">[] = [];
  tasks: Tables<"tasks">[] = [];
  notes: Tables<"activities">[] = [];
  consents: Tables<"consents">[] = [];
  map = new Map<string, string>();
  errors: { type: RecordType; recordId: string; message: string }[] = [];

  private rows(table: PageTable): { id: number }[] {
    return { field_definitions: this.fieldDefs, pipelines: this.pipelines, contacts: this.contacts, opportunities: this.opportunities, tasks: this.tasks, notes: this.notes }[table];
  }

  async page<T extends PageTable>(table: T, afterId: number | null, limit: number): Promise<PageRow<T>[]> {
    const rows = this.rows(table)
      .filter((r) => afterId === null || r.id > afterId)
      .sort((a, b) => a.id - b.id)
      .slice(0, limit);
    return structuredClone(rows) as PageRow<T>[];
  }

  async stagesFor(pipelineId: number) {
    return structuredClone(this.stages.filter((s) => s.pipeline_id === pipelineId).sort((a, b) => a.position - b.position || a.id - b.id));
  }

  async companyNames(ids: number[]) {
    return new Map(this.companies.filter((c) => ids.includes(c.id)).map((c) => [c.id, c.name] as const));
  }

  async getGhlId(type: RecordType, localId: number) {
    return this.map.get(`${type}:${localId}`) ?? null;
  }

  async getLocalId(type: RecordType, ghlId: string) {
    for (const [key, value] of this.map) if (value === ghlId && key.startsWith(`${type}:`)) return Number(key.slice(type.length + 1));
    return null;
  }

  async setMap(type: RecordType, localId: number, ghlId: string) {
    const owner = await this.getLocalId(type, ghlId);
    if (owner !== null && owner !== localId) throw new Error(`duplicate key: ${type} ${ghlId} already belongs to ${owner}`);
    this.map.set(`${type}:${localId}`, ghlId);
  }

  async clearMap(type: RecordType, localId: number) {
    this.map.delete(`${type}:${localId}`);
  }

  async findSharedContact(contactId: number, email: string | null, phone: string | null) {
    const wanted = email?.trim().toLowerCase();
    const ids = this.contacts
      .filter((c) => c.id !== contactId && ((wanted && c.email?.trim().toLowerCase() === wanted) || (phone && c.phone === phone)))
      .map((c) => c.id);
    return ids.length > 0 ? Math.min(...ids) : null;
  }

  async logError(type: RecordType, recordId: string, message: string) {
    this.errors.push({ type, recordId, message });
  }

  // ---------------------------------------------------------------- the import's writes

  private nextId(rows: { id: number }[]) {
    return Math.max(0, ...rows.map((r) => r.id)) + 1;
  }

  /** import_contacts in its fill-only mode as the database does it (supabase/migrations/..._import_contacts_fill_only.sql), one row at a time. */
  async importContacts(rows: PreparedRow[]) {
    return rows.map((row) => {
      const email = row.email?.trim().toLowerCase();
      const found = (email ? this.contacts.find((c) => c.email?.trim().toLowerCase() === email) : undefined) ?? (row.phone ? this.contacts.find((c) => c.phone === row.phone) : undefined);
      if (found) {
        found.first_name ??= row.first_name;
        found.last_name ??= row.last_name;
        found.email ??= row.email;
        found.phone ??= row.phone;
        found.source ??= row.source;
        const fresh = row.tags.filter((tag) => !found.tags.includes(tag));
        const added = fresh.slice(0, Math.max(MAX_TAGS - found.tags.length, 0)); // a contact keeps at most MAX_TAGS tags; its own are never removed
        found.tags = [...found.tags, ...added];
        found.custom = { ...row.custom, ...Object.fromEntries(Object.entries(found.custom as object).filter(([, v]) => v !== null)) }; // stored keys win
        return { contactId: found.id, created: false, tagsDropped: fresh.length - added.length };
      }
      if (row.missing_required.length > 0) return { contactId: null, created: false, tagsDropped: 0 };
      const id = this.nextId(this.contacts);
      this.contacts.push(contact({ id, first_name: row.first_name, last_name: row.last_name, email: row.email, phone: row.phone, source: row.source, tags: row.tags.slice(0, MAX_TAGS), custom: row.custom, imported_at: STAMP })); // as import_contacts sets it
      return { contactId: id, created: true, tagsDropped: Math.max(row.tags.length - MAX_TAGS, 0) };
    });
  }

  async getContact(id: number) {
    const found = this.contacts.find((c) => c.id === id);
    return found ? structuredClone(found) : null;
  }

  async updateContact(id: number, changes: ContactChanges) {
    Object.assign(this.contacts.find((c) => c.id === id)!, changes);
  }

  async insertFieldDefinition(field: NewField) {
    const id = this.nextId(this.fieldDefs);
    this.fieldDefs.push(fieldDef({ ...field, id }));
    return id;
  }

  async insertPipeline(row: { key: string; name: string; position?: number }) {
    const id = this.nextId(this.pipelines);
    this.pipelines.push({ ...base, position: 0, ...row, id });
    return id;
  }

  async insertStage(row: Omit<StageRow, "id" | "client_id" | "created_at" | "updated_at">) {
    const id = this.nextId(this.stages);
    this.stages.push({ ...base, ...row, id });
    return id;
  }

  async insertOpportunity(row: Parameters<SyncStore["insertOpportunity"]>[0]) {
    const id = this.nextId(this.opportunities);
    this.opportunities.push(opportunity({ location_id: null, contact_id: null, company_id: null, value_cents: 0, status: "open", owner_user_id: null, custom: {}, closed_at: null, ...row, id }));
    return id;
  }

  async insertTask(row: Parameters<SyncStore["insertTask"]>[0]) {
    const id = this.nextId(this.tasks);
    this.tasks.push(task({ ...row, id }));
    return id;
  }

  async insertNote({ contact_id, text, created_at }: { contact_id: number; text: string; created_at: string | null }) {
    const id = this.nextId(this.notes);
    this.notes.push(note({ id, contact_id, text, ...(created_at ? { created_at } : {}) }));
    return id;
  }

  async recordConsent(consent: NewConsent) {
    const newest = this.consents.filter((c) => c.contact_id === consent.contact_id && c.channel === consent.channel && c.purpose === consent.purpose).at(-1);
    if (newest?.status === consent.status) return false;
    this.consents.push({ ...base, id: this.nextId(this.consents), evidence: null, captured_at: STAMP, ...consent });
    return true;
  }
}
