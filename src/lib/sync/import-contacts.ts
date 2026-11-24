import { fitCustom, MAX_TAGS, prepareImportRows, tagsNotAdded, type PreparedRow } from "@/lib/contacts/prepare-import";
import { validateCustom } from "@/lib/fields/validate";
import { dndOn, type GhlContact, type GhlDndChannel } from "@/lib/ghl/types";
import { isRecord } from "@/lib/record";
import { PAGE_SIZE, type Outcome } from "./export-common";
import { readAll, type ImportCtx, type Phase } from "./import-common";
import type { ContactChanges, PageRow, SyncStore } from "./store";

// The import's contacts phase. A contact GHL sends is cleaned like a CSV row (prepareImportRows: email, phone, limits, required fields),
// with one difference: a custom value that is not valid is dropped and logged, and the contact still imports. Values over a length
// limit are cut or dropped with a note, never the whole contact (ruling 49).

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
    case "text": // also what a list without choices becomes: several chosen values are joined
      if (Array.isArray(value) && value.every((v) => typeof v === "string")) return value.join(", ");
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
  // C576 fix round 1 (EN900): text past its field's bound is cut to it and noted, not dropped whole (fitCustom)
  const fitted = fitCustom(fields.defs, input);
  notes.push(...fitted.warnings);
  const checked = validateCustom(fields.defs.map((d) => ({ ...d, required: false })), fitted.input);
  if (!checked.ok) {
    for (const [key, reason] of Object.entries(checked.errors)) {
      notes.push(`Field ${key}: ${reason}`);
      delete fitted.input[key];
    }
  }
  return fitted.input;
}

// GHL's do-not-disturb: the whole contact (`dnd`), or per channel, active or permanent (dndOn; engine Task 70). WhatsApp, Google and
// Facebook messages have no channel here.
const DND_CHANNELS = [["SMS", "sms"], ["Email", "email"], ["Call", "voice"]] as const satisfies readonly (readonly [GhlDndChannel, "sms" | "email" | "voice"])[];
const revokedChannels = (c: GhlContact) => DND_CHANNELS.filter(([ghl]) => dndOn(c, ghl)).map(([, channel]) => channel);

const isBlank = (value: unknown) => value == null || (typeof value === "string" && value.trim() === "") || (Array.isArray(value) && value.length === 0);

// What a contact we already have lacks and GHL has (ruling 42: an import never overwrites a value that is there). Null when there is nothing to add.
// Tags are added only up to MAX_TAGS (the contact's own are never removed); the ones that do not fit are reported in `notes`.
function gaps(existing: PageRow<"contacts">, row: PreparedRow, notes: string[]): ContactChanges | null {
  const changes: ContactChanges = {};
  for (const key of ["first_name", "last_name", "email", "phone", "source"] as const) {
    if (row[key] !== null && isBlank(existing[key])) changes[key] = row[key];
  }
  const fresh = row.tags.filter((tag) => !existing.tags.includes(tag));
  const tags = fresh.slice(0, Math.max(MAX_TAGS - existing.tags.length, 0));
  if (fresh.length > tags.length) notes.push(tagsNotAdded(fresh.length - tags.length));
  if (tags.length > 0) changes.tags = [...existing.tags, ...tags];
  const stored = isRecord(existing.custom) ? existing.custom : {};
  const missing = Object.entries(row.custom).filter(([key]) => !Object.hasOwn(stored, key) || isBlank(stored[key]));
  if (missing.length > 0) changes.custom = { ...stored, ...Object.fromEntries(missing) };
  return Object.keys(changes).length > 0 ? changes : null;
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

  // A contact that was imported before (or merged into one: an alias) gets what it lacks, unless it was deleted here since: then it is imported again.
  let existing: PageRow<"contacts"> | null = null;
  let mapType: "contact" | "contact_alias" = "contact";
  let mappedId = await store.getLocalId("contact", c.id);
  if (mappedId === null) {
    mappedId = await store.getLocalId("contact_alias", c.id);
    mapType = "contact_alias";
  }
  if (mappedId !== null) {
    existing = await store.getContact(mappedId);
    if (existing === null) await store.clearMap(mapType, mappedId);
  }

  let contactId: number;
  let outcome: Outcome = "skipped"; // nothing to add
  if (existing) {
    const changes = gaps(existing, row, notes);
    if (changes) {
      await store.updateContact(existing.id, changes);
      outcome = "updated";
    }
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
    outcome = result.created ? "created" : "updated";
    if (result.tagsDropped > 0) notes.push(tagsNotAdded(result.tagsDropped));
    const owner = await store.getGhlId("contact", contactId);
    if (owner === null || owner === c.id) {
      await store.setMap("contact", contactId, c.id);
    } else {
      // Another GHL contact with the same email or phone is already this contact (ruling 43). This one is its alias, so its deals,
      // tasks and notes land here too; a local contact has one alias.
      const alias = await store.getGhlId("contact_alias", contactId);
      if (alias === null) await store.setMap("contact_alias", contactId, c.id);
      else if (alias !== c.id) notes.push("Another GoHighLevel contact also matches this contact; its deals, tasks and notes are not imported");
    }
  }

  // The switches, as the import's (Task 28b), only for a channel whose revoked consent this import recorded, that is when GHL's
  // do-not-disturb changed since the last import (Task 28b M4): a member who turned the switch off is not overruled by every sync.
  const changed: ("sms" | "email" | "voice")[] = [];
  for (const channel of revokedChannels(c)) {
    if (await store.recordConsent({ contact_id: contactId, channel, purpose: "marketing", status: "revoked", source: "ghl_import" })) changed.push(channel);
  }
  if (changed.length > 0) await store.turnOnDnd(contactId, changed);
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
