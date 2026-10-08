import type { GhlFieldValue, OpportunityInput, UpsertContactInput } from "@/lib/ghl/types";
import type { ExportCtx, Outcome } from "./export-common";
import { claim, PAGE_SIZE, RecordError, sameName } from "./export-common";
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

// The contact fields that reached GHL (a field that failed to export is left out, its values are not sent).
async function mappedContactFields(store: SyncStore) {
  const fields: { key: string; type: string; ghlId: string }[] = [];
  let after: number | null = null;
  for (;;) {
    const defs: PageRow<"field_definitions">[] = await store.page("field_definitions", after, PAGE_SIZE);
    for (const def of defs) {
      const ghlId = def.object === "contact" ? await store.getGhlId("field", def.id) : null;
      if (ghlId !== null) fields.push({ key: def.key, type: def.type, ghlId });
    }
    if (defs.length < PAGE_SIZE) return fields;
    after = defs[defs.length - 1]!.id;
  }
}

// The GHL id of a record's contact. GHL attaches deals, tasks and notes to a contact, so a record without one cannot be sent.
async function ghlContact(store: SyncStore, localId: number | null): Promise<string> {
  if (localId === null) throw new RecordError("GHL requires a contact");
  const ghlId = await store.getGhlId("contact", localId);
  if (ghlId === null) throw new RecordError("The contact has not been exported to GHL");
  return ghlId;
}

export function contactsPhase({ ghl, store }: ExportCtx) {
  let fields: Awaited<ReturnType<typeof mappedContactFields>> | undefined;
  const companyNames = new Map<number, string | undefined>();

  return async (c: PageRow<"contacts">): Promise<Outcome> => {
    // GHL matches a contact by email, then phone. With neither it could not match it on the next run and would make a new one each time.
    if (text(c.email) === undefined && text(c.phone) === undefined) throw new RecordError("GHL needs an email or a phone number to match the contact");

    fields ??= await mappedContactFields(store);
    if (c.company_id !== null && !companyNames.has(c.company_id)) {
      companyNames.set(c.company_id, (await store.companyNames([c.company_id])).get(c.company_id));
    }
    const custom = typeof c.custom === "object" && c.custom !== null && !Array.isArray(c.custom) ? c.custom : {};
    const customFields = fields.flatMap((f) => {
      const value = Object.hasOwn(custom, f.key) ? toGhlValue(f.type, custom[f.key]) : undefined;
      return value === undefined ? [] : [{ id: f.ghlId, field_value: value }];
    });

    const input: UpsertContactInput = {
      firstName: text(c.first_name),
      lastName: text(c.last_name),
      email: text(c.email),
      phone: text(c.phone), // already E.164
      source: text(c.source),
      companyName: c.company_id === null ? undefined : companyNames.get(c.company_id),
      ...(customFields.length > 0 ? { customFields } : {}),
    };

    // ponytail: the client has no updateContact (the PUT does not take companyName), so a mapped contact goes through the upsert too.
    // GHL finds it by email or phone; if one of them changed here, GHL makes a new contact and the map moves to it.
    const known = await store.getGhlId("contact", c.id);
    const { id, isNew } = await ghl.upsertContact(input);
    if (id !== known && !(await claim(store, "contact", c.id, id))) {
      throw new RecordError("Another contact with the same email or phone is already in GHL");
    }
    if (c.tags.length > 0) await ghl.addContactTags(id, c.tags); // add-only; the upsert would overwrite tags
    return isNew ? "created" : "updated";
  };
}

// Searching one contact's deals for a page or three is plenty; the cap is a stop in case GHL ignores the contact filter.
const MAX_SEARCH_PAGES = 3;

export function opportunitiesPhase({ ghl, store }: ExportCtx) {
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

    // A stage of kind won or lost closes the deal in GHL as well (ruling 16); open stays open.
    const kind = (await stagesOf(o.pipeline_id)).find((s) => s.id === o.stage_id)?.kind ?? o.status;
    const deal: Omit<OpportunityInput, "contactId"> = {
      pipelineId,
      pipelineStageId,
      name: o.name,
      status: kind === "won" || kind === "lost" ? kind : "open",
      monetaryValue: o.value_cents / 100, // cents to dollars
    };

    const known = await store.getGhlId("opportunity", o.id);
    if (known !== null) {
      await ghl.updateOpportunity(known, deal);
      return "updated";
    }
    const existing = await findExisting(contactId, o.name);
    if (existing !== null) {
      await store.setMap("opportunity", o.id, existing);
      return "mapped";
    }
    const created = await ghl.createOpportunity({ ...deal, contactId });
    await store.setMap("opportunity", o.id, created.id);
    return "created";
  };
}

// Tasks and notes are created once and then left alone. A retry after a failure whose answer never arrived can duplicate one
// (they have no natural key to look for); that is accepted.

export function tasksPhase({ ghl, store }: ExportCtx) {
  return async (t: PageRow<"tasks">): Promise<Outcome> => {
    if ((await store.getGhlId("task", t.id)) !== null) return "skipped";
    const contactId = await ghlContact(store, t.contact_id);
    if (t.due_at === null) throw new RecordError("GHL requires a due date");
    const created = await ghl.createTask(contactId, { title: t.title, dueDate: t.due_at, completed: t.done_at !== null });
    await store.setMap("task", t.id, created.id);
    return "created";
  };
}

export function notesPhase({ ghl, store }: ExportCtx) {
  return async (n: PageRow<"notes">): Promise<Outcome> => {
    if ((await store.getGhlId("note", n.id)) !== null) return "skipped";
    const body = typeof n.body === "object" && n.body !== null && !Array.isArray(n.body) ? n.body.text : undefined;
    if (typeof body !== "string" || body.trim() === "") return "skipped"; // nothing to send
    const contactId = await ghlContact(store, n.contact_id);
    const created = await ghl.createNote(contactId, body);
    await store.setMap("note", n.id, created.id);
    return "created";
  };
}
