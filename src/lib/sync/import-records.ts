import { SENSITIVE_REMOVED, stripSensitive } from "@/lib/funding/sensitive";
import type { GhlOpportunity } from "@/lib/ghl/types";
import { PAGE_SIZE, type Outcome } from "./export-common";
import { isoOrNull, localContactOf, type ImportCtx, type Phase } from "./import-common";
import type { StageRow } from "./store";

// The import's record phases: deals, and the tasks and notes of the contacts. A record that was imported before (it is in sync_map)
// is left as it is, so changes made here since are never overwritten. A GHL record that cannot be placed yet is logged and skipped,
// and is picked up by a later run once what it needs has been imported. A Social Security or card number in a task title or note, which
// the database refuses (CR020), becomes "[removed]" and the record is imported, with a logged warning that holds no number.

// What a GHL deal status becomes here (our deals are open, won or lost).
const STATUS = new Map<string, "won" | "lost">([["won", "won"], ["lost", "lost"], ["abandoned", "lost"]]);

export function opportunitiesPhase({ ghl, store }: ImportCtx): Phase<GhlOpportunity> {
  const stages = new Map<number, Promise<StageRow[]>>();
  const stagesOf = (pipelineId: number) => {
    if (!stages.has(pipelineId)) stages.set(pipelineId, store.stagesFor(pipelineId));
    return stages.get(pipelineId)!;
  };

  return {
    type: "opportunity",

    async read(page) {
      const result = await ghl.searchOpportunities({ startAfterId: page, limit: PAGE_SIZE });
      return { items: result.opportunities, next: result.nextStartAfterId };
    },

    id: (o) => o.id,

    async handle(o) {
      if ((await store.getLocalId("opportunity", o.id)) !== null) return "skipped";

      const pipelineId = o.pipelineId ? await store.getLocalId("pipeline", o.pipelineId) : null;
      const stageId = o.pipelineStageId ? await store.getLocalId("stage", o.pipelineStageId) : null;
      if (pipelineId === null || stageId === null || !(await stagesOf(pipelineId)).some((s) => s.id === stageId)) {
        await store.logError("opportunity", o.id, "The deal's pipeline stage has not been imported");
        return "skipped";
      }
      const ghlContactId = o.contactId ?? o.contact?.id;
      const contactId = ghlContactId ? await localContactOf(store, ghlContactId) : null; // a contact that was merged into another counts as it
      if (ghlContactId && contactId === null) {
        await store.logError("opportunity", o.id, "The deal's contact has not been imported");
        return "skipped";
      }

      const status = STATUS.get(o.status ?? "") ?? "open";
      const dollars = typeof o.monetaryValue === "number" && Number.isFinite(o.monetaryValue) ? o.monetaryValue : 0;
      const id = await store.insertOpportunity({
        pipeline_id: pipelineId,
        stage_id: stageId,
        contact_id: contactId,
        name: typeof o.name === "string" && o.name.trim() !== "" ? o.name.trim() : "Untitled deal",
        value_cents: Math.max(0, Math.round(dollars * 100)),
        status,
        closed_at: status === "open" ? null : (isoOrNull(o.updatedAt) ?? isoOrNull(o.createdAt) ?? new Date().toISOString()),
      });
      await store.setMap("opportunity", id, o.id);
      return "created";
    },
  };
}

// The record of this phase is a GHL contact: its tasks and notes are read from GHL and the ones we do not have are inserted. The contacts
// are the local ones that came from GHL, by local id, each followed by the GHL contact that was merged into it (its alias), if any.
// The deadline is checked between contacts, not between a contact's tasks.
// A run that stops inside a contact (rate limit, token) does it again from its start, and what was inserted is found in sync_map.
type Item = { localId: number; ghlId: string };

export function tasksNotesPhase({ ghl, store }: ImportCtx): Phase<Item> {
  return {
    type: "contact",

    // The page is the id of the last local contact before it (null: from the start). An item is a GHL contact and the local one it stands for.
    async read(page) {
      const contacts = await store.page("contacts", page === null ? null : Number(page), PAGE_SIZE);
      const items: Item[] = [];
      for (const c of contacts) {
        for (const type of ["contact", "contact_alias"] as const) {
          const ghlId = await store.getGhlId(type, c.id);
          if (ghlId !== null) items.push({ localId: c.id, ghlId });
        }
      }
      return { items, next: contacts.length < PAGE_SIZE ? null : String(contacts[contacts.length - 1]!.id) };
    },

    id: (item) => item.ghlId,

    async handle({ localId, ghlId }) {
      const outcomes: Outcome[] = [];
      for (const t of await ghl.listTasks(ghlId)) {
        if ((await store.getLocalId("task", t.id)) !== null) {
          outcomes.push("skipped");
          continue;
        }
        const title = stripSensitive(typeof t.title === "string" && t.title.trim() !== "" ? t.title.trim() : "Task");
        const id = await store.insertTask({
          contact_id: localId,
          title: title.text,
          due_at: isoOrNull(t.dueDate),
          done_at: t.completed === true ? new Date().toISOString() : null, // GHL does not say when
        });
        await store.setMap("task", id, t.id);
        if (title.removed > 0) await store.logError("task", t.id, SENSITIVE_REMOVED);
        outcomes.push("created");
      }
      for (const n of await ghl.listNotes(ghlId)) {
        if (typeof n.body !== "string" || n.body.trim() === "") {
          outcomes.push("skipped"); // nothing to keep
          continue;
        }
        if ((await store.getLocalId("note", n.id)) !== null) {
          outcomes.push("skipped");
          continue;
        }
        const body = stripSensitive(n.body);
        const id = await store.insertNote({ contact_id: localId, text: body.text, created_at: isoOrNull(n.dateAdded) });
        await store.setMap("note", id, n.id);
        if (body.removed > 0) await store.logError("note", n.id, SENSITIVE_REMOVED);
        outcomes.push("created");
      }
      return outcomes;
    },
  };
}
