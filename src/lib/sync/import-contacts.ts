import { prepareImportRows, type PreparedRow } from "@/lib/contacts/prepare-import";
import { validateCustom } from "@/lib/fields/validate";
import type { GhlContact, GhlDndChannel } from "@/lib/ghl/types";
import { PAGE_SIZE, type Outcome } from "./export-common";
import { readAll, type ImportCtx, type Phase } from "./import-common";
import type { ContactChanges, PageRow, SyncStore } from "./store";

// The import's contacts phase. A contact GHL sends is cleaned like a CSV row (prepareImportRows: email, phone, limits, required fields),
// with one difference: a custom value that is not valid is dropped and logged, and the contact still imports.

type Def = PageRow<"field_definitions">;
type Fields = { defs: Def[]; byGhlId: Map<string, Def> };

// Our contact fields, and which GHL field each one was mapped to by the fields phase.
async function loadFields(store: SyncStore): Promise<Fields> {
  const defs = (await readAll(store, "field_definitions")).filter((d) => d.object === "contact");
  const byGhlId = new Map<string, Def>();
  for (const def of defs) {
    const ghlId = await store.getGhlId("field", def.id);
    if (ghlId !== null) byGhlId.set(ghlId, def);
  }
  return { defs, byGhlId };
}

// A value as GHL sends it, in the form validateCustom takes.
function fromGhlValue(type: string, value: unknown): unknown {
  switch (type) {
    case "text":
      return typeof value === "number" || typeof value === "boolean" ? String(value) : value;
    case "date": // a date may come with a time: the day is kept
      return typeof value === "string" ? (/^(\d{4}-\d{2}-\d{2})T/.exec(value)?.[1] ?? value) : value;
    case "multi-select": // a single choice may come as a plain value
      return typeof value === "string" ? [value] : value;
    default: // money in dollars, number, dropdown, phone: validateCustom reads them as they are
      return value;
  }
}

// The contact's custom values by our field keys. A value that is not valid for its field is left out and reported in `notes`.
function customOf(c: GhlContact, fields: Fields, notes: string[]): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const { id, value } of c.customFields ?? []) {
    const def = fields.byGhlId.get(id);
    if (def) input[def.key] = fromGhlValue(def.type, value);
  }
  const checked = validateCustom(fields.defs.map((d) => ({ ...d, required: false })), input);
  if (!checked.ok) {
    for (const [key, reason] of Object.entries(checked.errors)) {
      notes.push(`Field ${key}: ${reason}`);
      delete input[key];
    }
  }
  return input;
}

// GHL's do-not-disturb: the whole contact (`dnd`), or per channel. WhatsApp, Google and Facebook messages have no channel here.
const DND_CHANNELS = [["SMS", "sms"], ["Email", "email"], ["Call", "voice"]] as const satisfies readonly (readonly [GhlDndChannel, string])[];
const revokedChannels = (c: GhlContact) => DND_CHANNELS.filter(([ghl]) => c.dnd === true || c.dndSettings?.[ghl]?.status === "active").map(([, channel]) => channel);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

// What GHL says about a contact we already have: what it sends wins, what it leaves out stays, tags are added to.
function changesFor(existing: PageRow<"contacts">, row: PreparedRow): ContactChanges {
  const changes: ContactChanges = {
    tags: [...new Set([...existing.tags, ...row.tags])],
    custom: { ...(isObject(existing.custom) ? existing.custom : {}), ...row.custom },
  };
  for (const key of ["first_name", "last_name", "email", "phone", "source"] as const) if (row[key] !== null) changes[key] = row[key];
  return changes;
}

// Saves one GHL contact. Problems that do not stop it (a value dropped, a phone left empty) go to `notes`.
async function importContact(c: GhlContact, fields: Fields, store: SyncStore, notes: string[]): Promise<Outcome> {
  const custom = customOf(c, fields, notes);
  const prepared = prepareImportRows(
    [{ first_name: c.firstName, last_name: c.lastName, email: c.email, phone: c.phone, source: c.source, tags: c.tags, custom }],
    fields.defs,
  );
  notes.push(...prepared.warnings.map((w) => w.message));
  const row = prepared.rows[0];
  if (!row) return "skipped";

  // A contact that was imported before is updated, unless it was deleted here since: then it is imported again.
  let existing: PageRow<"contacts"> | null = null;
  const mappedId = await store.getLocalId("contact", c.id);
  if (mappedId !== null) {
    existing = await store.getContact(mappedId);
    if (existing === null) await store.clearMap("contact", mappedId);
  }

  let contactId: number;
  let outcome: Outcome = "updated";
  if (existing) {
    await store.updateContact(existing.id, changesFor(existing, row));
    contactId = existing.id;
  } else {
    // ponytail: one call per contact (each is its own transaction); send a page at once if 10,000 contacts take too long.
    // A contact with neither email nor phone cannot be found again, so a run that stops between this call and the map below
    // makes a second copy of such a contact on the next run.
    const [result] = await store.importContacts([row]);
    if (!result || result.contactId === null) {
      for (const key of row.missing_required) notes.push(`New contact not created: missing required field ${key}`);
      return "skipped";
    }
    contactId = result.contactId;
    if (result.created) outcome = "created";
    const owner = await store.getGhlId("contact", contactId);
    if (owner !== null && owner !== c.id) {
      // Another GHL contact with the same email or phone is already this contact. It got this one's data, but only one GHL id can be mapped.
      notes.push(`Shares email or phone with another GHL contact; merged into contact #${contactId}`);
    } else {
      await store.setMap("contact", contactId, c.id);
    }
  }

  for (const channel of revokedChannels(c)) {
    await store.recordConsent({ contact_id: contactId, channel, purpose: "marketing", status: "revoked", source: "ghl_import" });
  }
  return outcome;
}

export function contactsPhase({ ghl, store }: ImportCtx): Phase<GhlContact> {
  let fields: Fields | undefined;

  return {
    type: "contact",

    async read(page) {
      const result = await ghl.searchContacts({ startAfterId: page, limit: PAGE_SIZE });
      return { items: result.contacts, next: result.nextStartAfterId };
    },

    id: (c) => c.id,

    async handle(c) {
      fields ??= await loadFields(store);
      const notes: string[] = [];
      const outcome = await importContact(c, fields, store, notes);
      for (const message of notes) await store.logError("contact", c.id, message);
      return outcome;
    },
  };
}
