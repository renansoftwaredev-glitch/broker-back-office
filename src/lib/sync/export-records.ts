import type { GhlCustomFieldInput, GhlFieldValue, OpportunityInput, UpdateContactInput } from "@/lib/ghl/types";
import type { ExportCtx, Outcome } from "./export-common";
import { claim, PAGE_SIZE, RecordError, sameName, updateMapped } from "./export-common";
import type { PageRow, StageRow, SyncStore } from "./store";

// The export's record phases: contacts, deals, tasks and notes. Each one is a function from a local row to what happened to it;
// a problem with one record is thrown as a RecordError (or a GhlRequestError) and the driver reports it and goes on.

const text = (value: string | null) => (value !== null && value.trim() !== "" ? value : undefined);

// Our stored value of a custom field as GHL wants it. Nothing (undefined) when there is no usable value.
function toGhlValue(type: string, raw: unknown): GhlFieldValue | undefined {
  switch (type) {
    case "money": // stored as integer cents, GHL takes dollars
      return typeof raw === "number" ? raw / 100 : undefined;
    case "number":
      return typeof raw === "number" ? raw : undefined;
    case "boolean": // a SINGLE_OPTIONS field with the choices Yes and No
      return typeof raw === "boolean" ? (raw ? "Yes" : "No") : undefined;
    case "multi-select": {
      const chosen = Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : [];
      return chosen.length > 0 ? chosen : undefined;
    }
    default: // text, date (YYYY-MM-DD), dropdown, phone, email, url
      return typeof raw === "string" && raw.trim() !== "" ? raw : undefined;
  }
}

// The custom fields of one object that reached GHL (a field that failed to export is left out, its values are not sent).
type MappedField = { key: string; type: string; ghlId: string };
async function mappedFields(store: SyncStore, object: "contact" | "opportunity"): Promise<MappedField[]> {
  const fields: MappedField[] = [];
  let after: number | null = null;
  for (;;) {
    const defs: PageRow<"field_definitions">[] = await store.page("field_definitions", after, PAGE_SIZE);
    for (const def of defs) {
      const ghlId = def.object === object ? await store.getGhlId("field", def.id) : null;
      if (ghlId !== null) fields.push({ key: def.key, type: def.type, ghlId });
    }
    if (defs.length < PAGE_SIZE) return fields;
    after = defs[defs.length - 1]!.id;
  }
}

// A record's `custom` values, for the fields that are mapped. Blank values and keys without a mapped field are left out.
function customFieldsOf(fields: MappedField[], custom: unknown): GhlCustomFieldInput[] {
  const values = typeof custom === "object" && custom !== null && !Array.isArray(custom) ? (custom as Record<string, unknown>) : {};
  return fields.flatMap((f) => {
    const value = Object.hasOwn(values, f.key) ? toGhlValue(f.type, values[f.key]) : undefined;
    return value === undefined ? [] : [{ id: f.ghlId, fieldValue: value }];
  });
}

// The GHL id of a record's contact. GHL attaches deals, tasks and notes to a contact, so a record without one cannot be sent.
async function ghlContact(store: SyncStore, localId: number | null): Promise<string> {
  if (localId === null) throw new RecordError("GHL requires a contact");
  const ghlId = await store.getGhlId("contact", localId);
  if (ghlId === null) throw new RecordError("The contact has not been exported to GHL");
  return ghlId;
}

export function contactsPhase({ ghl, store }: ExportCtx) {
  let fields: MappedField[] | undefined;
  const companyNames = new Map<number, string | undefined>();

  return async (c: PageRow<"contacts">): Promise<Outcome> => {
    fields ??= await mappedFields(store, "contact");
    if (c.company_id !== null && !companyNames.has(c.company_id)) {
      companyNames.set(c.company_id, (await store.companyNames([c.company_id])).get(c.company_id));
    }
    const customFields = customFieldsOf(fields, c.custom);
    const fieldsToSend: UpdateContactInput = {
      firstName: text(c.first_name),
      lastName: text(c.last_name),
      email: text(c.email),
      phone: text(c.phone), // already E.164
      source: text(c.source),
      ...(customFields.length > 0 ? { customFields } : {}),
    };

    let ghlId = await store.getGhlId("contact", c.id);
    let isNew = false;
    if (ghlId !== null) {
      // Ruling 39: a contact that was exported is updated by its id, never matched again by email or phone (a changed email
      // would otherwise make a second GHL contact). GHL's update has no companyName, so a company change is not sent.
      // It needs no email or phone: it is found by its id, so a contact that lost both still updates.
      const mapped = ghlId;
      await updateMapped(store, "contact", c.id, () => ghl.updateContact(mapped, fieldsToSend), () => ghl.getContact(mapped));
    } else {
      // GHL matches a contact by email, then phone. With neither it could not match it on the next run and would make a new one each time.
      if (text(c.email) === undefined && text(c.phone) === undefined) throw new RecordError("GHL needs an email or a phone number to match the contact");
      // Ruling 38: GHL's upsert merges contacts with the same email or phone into one, and two local contacts would overwrite
      // each other in it on every run. Such contacts wait until they are merged here.
      const other = await store.findSharedContact(c.id, c.email, c.phone);
      if (other !== null) {
        await store.logError("contact", String(c.id), `Shares email or phone with contact #${other}; merge them in Trifecta first`);
        return "skipped";
      }
      const company = c.company_id === null ? undefined : companyNames.get(c.company_id);
      const upserted = await ghl.upsertContact({ ...fieldsToSend, companyName: company });
      if (!(await claim(store, "contact", c.id, upserted.id))) {
        throw new RecordError("Another contact is already mapped to the GHL contact with this email or phone");
      }
      ghlId = upserted.id;
      isNew = upserted.isNew;
    }
    if (c.tags.length > 0) await ghl.addContactTags(ghlId, c.tags); // add-only; the upsert and the update would overwrite tags
    return isNew ? "created" : "updated";
  };
}

// Searching one contact's deals for a page or three is plenty; the cap is a stop in case GHL ignores the contact filter.
const MAX_SEARCH_PAGES = 3;

export function opportunitiesPhase({ ghl, store }: ExportCtx) {
  let fields: MappedField[] | undefined;
  const stages = new Map<number, Promise<StageRow[]>>();
  const stagesOf = (pipelineId: number) => {
    if (!stages.has(pipelineId)) stages.set(pipelineId, store.stagesFor(pipelineId));
    return stages.get(pipelineId)!;
  };

  // Ruling 37. A create is not retried, so after a failure that left the deal in GHL the next run would make a second one.
  // Look for a deal of the same contact with the same name that no other local deal owns, and map to it.
  async function findExisting(contactId: string, name: string): Promise<string | null> {
    let after: string | null = null;
    for (let page = 0; page < MAX_SEARCH_PAGES; page++) {
      const result = await ghl.searchOpportunities({ contactId, limit: PAGE_SIZE, startAfterId: after });
      for (const found of result.opportunities) {
        const foundContact = found.contactId ?? found.contact?.id; // trust the answer, not the filter
        if (foundContact === contactId && found.name !== undefined && sameName(found.name, name) && (await store.getLocalId("opportunity", found.id)) === null) {
          return found.id;
        }
      }
      if (result.nextStartAfterId === null) return null;
      after = result.nextStartAfterId;
    }
    return null;
  }

  return async (o: PageRow<"opportunities">): Promise<Outcome> => {
    const contactId = await ghlContact(store, o.contact_id);
    const pipelineId = await store.getGhlId("pipeline", o.pipeline_id);
    if (pipelineId === null) throw new RecordError("The pipeline is not in GHL");
    const pipelineStageId = await store.getGhlId("stage", o.stage_id);
    if (pipelineStageId === null) throw new RecordError("The stage is not in the GHL pipeline");

    fields ??= await mappedFields(store, "opportunity");
    const customFields = customFieldsOf(fields, o.custom);
    // A stage of kind won or lost closes the deal in GHL as well (ruling 16); open stays open.
    const kind = (await stagesOf(o.pipeline_id)).find((s) => s.id === o.stage_id)?.kind ?? o.status;
    const deal: Omit<OpportunityInput, "contactId"> = {
      pipelineId,
      pipelineStageId,
      name: o.name,
      status: kind === "won" || kind === "lost" ? kind : "open",
      monetaryValue: o.value_cents / 100, // cents to dollars
      ...(customFields.length > 0 ? { customFields } : {}),
    };

    const known = await store.getGhlId("opportunity", o.id);
    if (known !== null) {
      await updateMapped(store, "opportunity", o.id, () => ghl.updateOpportunity(known, deal), () => ghl.getOpportunity(known));
      return "updated";
    }
    const existing = await findExisting(contactId, o.name);
    if (existing !== null) {
      await store.setMap("opportunity", o.id, existing);
      // it may be an older version of this deal
      await updateMapped(store, "opportunity", o.id, () => ghl.updateOpportunity(existing, deal), () => ghl.getOpportunity(existing));
      return "mapped";
    }
    const created = await ghl.createOpportunity({ ...deal, contactId });
    await store.setMap("opportunity", o.id, created.id);
    return "created";
  };
}

// Tasks and notes are created once and updated after that. A create whose answer never arrived can leave a duplicate on the next
// run (they have no natural key to look for); that is accepted.

export function tasksPhase({ ghl, store }: ExportCtx) {
  return async (t: PageRow<"tasks">): Promise<Outcome> => {
    const contactId = await ghlContact(store, t.contact_id);
    const known = await store.getGhlId("task", t.id);
    if (known !== null) {
      // A cleared due date is not sent (GHL's due date cannot be emptied by leaving it out); the others are.
      const changes = { title: t.title, completed: t.done_at !== null, ...(t.due_at !== null ? { dueDate: t.due_at } : {}) };
      await updateMapped(store, "task", t.id, () => ghl.updateTask(contactId, known, changes), () => ghl.getTask(contactId, known));
      return "updated";
    }
    if (t.due_at === null) throw new RecordError("GHL requires a due date");
    const created = await ghl.createTask(contactId, { title: t.title, dueDate: t.due_at, completed: t.done_at !== null });
    await store.setMap("task", t.id, created.id);
    return "created";
  };
}

export function notesPhase({ ghl, store }: ExportCtx) {
  return async (n: PageRow<"notes">): Promise<Outcome> => {
    const body = typeof n.body === "object" && n.body !== null && !Array.isArray(n.body) ? n.body.text : undefined;
    if (typeof body !== "string" || body.trim() === "") return "skipped"; // nothing to send
    const contactId = await ghlContact(store, n.contact_id);
    const known = await store.getGhlId("note", n.id);
    if (known !== null) {
      await updateMapped(store, "note", n.id, () => ghl.updateNote(contactId, known, body), () => ghl.getNote(contactId, known));
      return "updated";
    }
    const created = await ghl.createNote(contactId, body);
    await store.setMap("note", n.id, created.id);
    return "created";
  };
}
