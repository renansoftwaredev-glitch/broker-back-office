// An in-memory stand-in for the GHL client, for the sync tests. It keeps what GHL would hold, records every call
// (`calls` has the method names, `args` the arguments) and can be told to fail.
import {
  GhlAuthError,
  GhlRateLimitError,
  GhlRequestError,
  type GhlContact,
  type GhlCustomField,
  type GhlModel,
  type GhlNote,
  type GhlOpportunity,
  type GhlPipeline,
  type GhlTask,
  type UpsertContactInput,
} from "@/lib/ghl/types";
import type { ExportGhl } from "@/lib/sync/export-common";

type Args = unknown[];

export class FakeGhl implements ExportGhl {
  calls: string[] = [];
  args: Record<string, Args[]> = {};
  fields: (GhlCustomField & { model: GhlModel })[] = [];
  pipelines: GhlPipeline[] = [];
  contacts = new Map<string, GhlContact>();
  opportunities = new Map<string, GhlOpportunity>();
  tasks = new Map<string, GhlTask>();
  notes = new Map<string, GhlNote>();
  /** Runs at the start of every call (a test advances its clock here). */
  onCall: (() => void) | null = null;
  /** When true, searchOpportunities ignores `contactId` (as if GHL did not know the parameter). */
  ignoreContactFilter = false;
  /** When true, createPipeline answers with its stages in reverse order (their `position` still says the real order). */
  reverseNewStages = false;

  private next = 0;
  private failingEmails = new Map<string, { status: number; code?: string }>();
  private revokeAt: number | null = null;
  private rateLimitAt: number | null = null;
  private createThenFail = new Set<string>();
  private answers = new Map<string, number>();

  private id(prefix: string) {
    return `${prefix}${++this.next}`;
  }

  // ---------------------------------------------------------------- how a test steers it

  /** Upserting a contact with this email fails with an HTTP `status` error (and GHL's error `code`, if given). */
  failContact(email: string, status: number, code?: string) {
    this.failingEmails.set(email.toLowerCase(), { status, code });
  }
  clearFailures() {
    this.failingEmails.clear();
    this.createThenFail.clear();
    this.rateLimitAt = null;
    this.answers.clear();
  }
  /** After `n` more calls every call is answered 401, until restoreToken(). */
  revokeAfter(n: number) {
    this.revokeAt = this.calls.length + n;
  }
  restoreToken() {
    this.revokeAt = null;
  }
  /** After `n` more calls every call is answered 429, until clearFailures(). */
  rateLimitAfter(n: number) {
    this.rateLimitAt = this.calls.length + n;
  }
  /** Every `method` call (updateContact) fails with this HTTP status, whether the record exists or not, until clearFailures(). */
  answerWith(method: string, status: number) {
    this.answers.set(method, status);
  }
  /** The next `method` call (createOpportunity) makes the record and then fails with a 503, as when GHL answers too late. */
  failAfterCreating(method: string) {
    this.createThenFail.add(method);
  }

  seedContact(input: { email: string; phone?: string }): string {
    const id = this.id("c");
    this.contacts.set(id, { id, tags: [], ...input });
    return id;
  }
  seedOpportunity(input: { name: string; contactId: string }): string {
    const id = this.id("o");
    this.opportunities.set(id, { id, ...input });
    return id;
  }

  /** The arguments of every call to `method`. */
  argsOf(method: string): Args[] {
    return this.args[method] ?? [];
  }
  count(method: string): number {
    return this.calls.filter((c) => c === method).length;
  }

  private enter(method: string, args: Args) {
    this.calls.push(method);
    (this.args[method] ??= []).push(args);
    this.onCall?.();
    if (this.revokeAt !== null && this.calls.length > this.revokeAt) throw new GhlAuthError(401, "token revoked");
    if (this.rateLimitAt !== null && this.calls.length > this.rateLimitAt) throw new GhlRateLimitError(5000);
    const status = this.answers.get(method);
    if (status !== undefined) throw new GhlRequestError(status, status === 404 ? "not found" : "failed");
  }

  private failIfAsked(method: string) {
    if (this.createThenFail.delete(method)) throw new GhlRequestError(503, "GHL answered too late");
  }

  // ---------------------------------------------------------------- the client's methods

  listCustomFields: ExportGhl["listCustomFields"] = async (model) => {
    this.enter("listCustomFields", [model]);
    return this.fields.filter((f) => f.model === model).map((f) => ({ ...f }));
  };

  createCustomField: ExportGhl["createCustomField"] = async (input) => {
    this.enter("createCustomField", [input]);
    const field = { id: this.id("f"), name: input.name, dataType: input.dataType, model: input.model, picklistOptions: input.options ? [...input.options] : undefined };
    this.fields.push(field);
    return { ...field };
  };

  listPipelines: ExportGhl["listPipelines"] = async () => {
    this.enter("listPipelines", []);
    return structuredClone(this.pipelines);
  };

  createPipeline: ExportGhl["createPipeline"] = async (input) => {
    this.enter("createPipeline", [input]);
    const stages = input.stages.map((s, position) => ({ id: this.id("s"), name: s.name, position }));
    const pipeline = { id: this.id("p"), name: input.name, stages };
    this.pipelines.push(pipeline);
    return structuredClone({ ...pipeline, stages: this.reverseNewStages ? [...stages].reverse() : stages });
  };

  upsertContact: ExportGhl["upsertContact"] = async (input: UpsertContactInput) => {
    this.enter("upsertContact", [input]);
    const email = input.email?.toLowerCase();
    const failure = email ? this.failingEmails.get(email) : undefined;
    if (failure) throw new GhlRequestError(failure.status, "invalid contact", failure.code);
    const found = [...this.contacts.values()].find((c) => (email && c.email?.toLowerCase() === email) || (input.phone && c.phone === input.phone));
    if (found) {
      Object.assign(found, input);
      return { id: found.id, isNew: false };
    }
    const id = this.id("c");
    this.contacts.set(id, { id, tags: [], ...input });
    return { id, isNew: true };
  };

  getContact: ExportGhl["getContact"] = async (id) => {
    this.enter("getContact", [id]);
    const contact = this.contacts.get(id);
    if (!contact) throw new GhlRequestError(404, "contact not found");
    return { ...contact };
  };

  getOpportunity: ExportGhl["getOpportunity"] = async (id) => {
    this.enter("getOpportunity", [id]);
    const opportunity = this.opportunities.get(id);
    if (!opportunity) throw new GhlRequestError(404, "opportunity not found");
    return { ...opportunity };
  };

  getTask: ExportGhl["getTask"] = async (contactId, taskId) => {
    this.enter("getTask", [contactId, taskId]);
    const task = this.tasks.get(taskId);
    if (!task) throw new GhlRequestError(404, "task not found");
    return { ...task };
  };

  getNote: ExportGhl["getNote"] = async (contactId, noteId) => {
    this.enter("getNote", [contactId, noteId]);
    const note = this.notes.get(noteId);
    if (!note) throw new GhlRequestError(404, "note not found");
    return { ...note };
  };

  updateContact: ExportGhl["updateContact"] = async (id, input) => {
    this.enter("updateContact", [id, input]);
    const contact = this.contacts.get(id);
    if (!contact) throw new GhlRequestError(404, "contact not found");
    Object.assign(contact, Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)));
  };

  addContactTags: ExportGhl["addContactTags"] = async (contactId, tags) => {
    this.enter("addContactTags", [contactId, tags]);
    const contact = this.contacts.get(contactId);
    if (!contact) throw new GhlRequestError(404, "contact not found");
    contact.tags = [...new Set([...(contact.tags ?? []), ...tags])];
  };

  createOpportunity: ExportGhl["createOpportunity"] = async (input) => {
    this.enter("createOpportunity", [input]);
    const opportunity = { id: this.id("o"), ...input };
    this.opportunities.set(opportunity.id, opportunity);
    this.failIfAsked("createOpportunity");
    return { ...opportunity };
  };

  updateOpportunity: ExportGhl["updateOpportunity"] = async (id, input) => {
    this.enter("updateOpportunity", [id, input]);
    const opportunity = this.opportunities.get(id);
    if (!opportunity) throw new GhlRequestError(404, "opportunity not found");
    Object.assign(opportunity, input);
    return { ...opportunity };
  };

  // Pages of `limit`, as GHL does; the cursor is the index to continue from.
  searchOpportunities: ExportGhl["searchOpportunities"] = async (input) => {
    this.enter("searchOpportunities", [input]);
    const all = [...this.opportunities.values()].filter((o) => this.ignoreContactFilter || !input.contactId || o.contactId === input.contactId);
    const from = input.startAfterId ? Number(input.startAfterId) : 0;
    const page = all.slice(from, from + input.limit);
    return { opportunities: page.map((o) => ({ ...o })), total: all.length, nextStartAfterId: from + input.limit < all.length ? String(from + input.limit) : null };
  };

  createTask: ExportGhl["createTask"] = async (contactId, input) => {
    this.enter("createTask", [contactId, input]);
    const task = { id: this.id("t"), contactId, ...input };
    this.tasks.set(task.id, task);
    return { ...task };
  };

  updateTask: ExportGhl["updateTask"] = async (contactId, taskId, input) => {
    this.enter("updateTask", [contactId, taskId, input]);
    const task = this.tasks.get(taskId);
    if (!task) throw new GhlRequestError(404, "task not found");
    Object.assign(task, input);
    return { ...task };
  };

  updateNote: ExportGhl["updateNote"] = async (contactId, noteId, body) => {
    this.enter("updateNote", [contactId, noteId, body]);
    const note = this.notes.get(noteId);
    if (!note) throw new GhlRequestError(404, "note not found");
    note.body = body;
    return { ...note };
  };

  createNote: ExportGhl["createNote"] = async (contactId, body) => {
    this.enter("createNote", [contactId, body]);
    const note = { id: this.id("n"), contactId, body };
    this.notes.set(note.id, note);
    return { ...note };
  };
}
