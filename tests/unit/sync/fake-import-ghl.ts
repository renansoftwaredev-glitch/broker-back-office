// An in-memory stand-in for the GHL account the import reads. It holds what a test puts in it, answers only the read calls
// (ImportGhl has no other), records every call, pages like GHL does, and can be told to fail.
import { GhlAuthError, GhlRateLimitError, GhlRequestError, type GhlContact, type GhlCustomField, type GhlModel, type GhlNote, type GhlOpportunity, type GhlPipeline, type GhlTask } from "@/lib/ghl/types";
import type { ImportGhl } from "@/lib/sync/import-common";

export class FakeImportGhl implements ImportGhl {
  calls: string[] = [];
  args: Record<string, unknown[][]> = {};
  fields: (GhlCustomField & { model: GhlModel })[] = [];
  pipelines: GhlPipeline[] = [];
  contacts: GhlContact[] = [];
  opportunities: GhlOpportunity[] = [];
  tasks: GhlTask[] = [];
  notes: GhlNote[] = [];
  /** Runs at the start of every call (a test advances its clock here). */
  onCall: (() => void) | null = null;

  private revokeAt: number | null = null;
  private rateLimitAt: number | null = null;
  private failing = new Map<string, number>();

  revokeAfter(n: number) {
    this.revokeAt = this.calls.length + n;
  }
  restoreToken() {
    this.revokeAt = null;
  }
  rateLimitAfter(n: number) {
    this.rateLimitAt = this.calls.length + n;
  }
  clearFailures() {
    this.rateLimitAt = null;
    this.failing.clear();
  }
  /** Every `method` call fails with this HTTP status until clearFailures(). */
  answerWith(method: string, status: number) {
    this.failing.set(method, status);
  }

  count(method: string) {
    return this.calls.filter((c) => c === method).length;
  }
  argsOf(method: string) {
    return this.args[method] ?? [];
  }

  private enter(method: string, args: unknown[]) {
    this.calls.push(method);
    (this.args[method] ??= []).push(args);
    this.onCall?.();
    if (this.revokeAt !== null && this.calls.length > this.revokeAt) throw new GhlAuthError(401, "token revoked");
    if (this.rateLimitAt !== null && this.calls.length > this.rateLimitAt) throw new GhlRateLimitError(5000);
    const status = this.failing.get(method);
    if (status !== undefined) throw new GhlRequestError(status, "failed");
  }

  // Pages of `limit`; the cursor is the index to continue from.
  private page<T>(all: T[], startAfterId: string | null | undefined, limit: number) {
    const from = startAfterId ? Number(startAfterId) : 0;
    return { items: all.slice(from, from + limit).map((x) => structuredClone(x)), total: all.length, nextStartAfterId: from + limit < all.length ? String(from + limit) : null };
  }

  listCustomFields: ImportGhl["listCustomFields"] = async (model) => {
    this.enter("listCustomFields", [model]);
    return structuredClone(this.fields.filter((f) => f.model === model));
  };

  listPipelines: ImportGhl["listPipelines"] = async () => {
    this.enter("listPipelines", []);
    return structuredClone(this.pipelines);
  };

  searchContacts: ImportGhl["searchContacts"] = async (input) => {
    this.enter("searchContacts", [input]);
    const { items, total, nextStartAfterId } = this.page(this.contacts, input.startAfterId, input.limit);
    return { contacts: items, total, nextStartAfterId };
  };

  searchOpportunities: ImportGhl["searchOpportunities"] = async (input) => {
    this.enter("searchOpportunities", [input]);
    const { items, total, nextStartAfterId } = this.page(this.opportunities, input.startAfterId, input.limit);
    return { opportunities: items, total, nextStartAfterId };
  };

  listTasks: ImportGhl["listTasks"] = async (contactId) => {
    this.enter("listTasks", [contactId]);
    if (!this.contacts.some((c) => c.id === contactId)) throw new GhlRequestError(404, "contact not found");
    return structuredClone(this.tasks.filter((t) => t.contactId === contactId));
  };

  listNotes: ImportGhl["listNotes"] = async (contactId) => {
    this.enter("listNotes", [contactId]);
    return structuredClone(this.notes.filter((n) => n.contactId === contactId));
  };
}
