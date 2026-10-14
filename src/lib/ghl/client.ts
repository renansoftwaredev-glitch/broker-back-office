// GHL (HighLevel) REST client for one sub-account (location), authenticated with a Private Integration Token.
//
// Every call: waits for the throttle, sends `Authorization: Bearer <token>` and `Version: v3`, times out after 20 s.
// With a `deadline` (the worker's: when its batch must stop) a call also never runs past deadline + 5 s, and once the deadline has
// passed nothing is retried. A call that is cut short is a GhlRequestError (status 0) with `repeatable` true when it was never sent or when
// repeating it gives the same result (the calls that opt in to retries). Once the deadline has passed the export and import drivers read a
// repeatable status 0 as "time is up" (cutOffByDeadline) and stop the batch before the record, a few times (MAX_CUT_OFFS) before they count
// the record failed. A create that was sent and then lost is not repeatable: it is that record's failure at once.
//   * 429  -> GhlRateLimitError (Retry-After); not retried here, the worker pauses the job.
//   * 401, 403 -> GhlAuthError; not retried.
//   * other 4xx -> GhlRequestError; not retried.
//   * 5xx, network errors and timeouts -> retried 3 times (500, 1000, 2000 ms), then GhlRequestError (status 0 when
//     GHL could not be reached), but ONLY for calls that give the same result when repeated: reads, the contact upsert
//     (GHL matches the existing contact), adding tags, and the PUTs (updateContact, updateOpportunity, updateTask, updateNote).
//     The creates (custom field, pipeline, opportunity, task, note, a text) are tried once: after a 5xx or a timeout GHL may
//     have made the record anyway, a retry would make a second one, and sync_map is written only once an answer arrives.
//     The caller gets the error and reports that record as failed.
// The client never logs, and a thrown error carries only the status and GHL's own error text (with the token cut out):
// never the request, its headers, or a response body that holds contact data.
//
// Endpoints and fields were checked against https://marketplace.gohighlevel.com/docs/ghl/... (October 2026).

import { testBase } from "@/lib/connectors/test-override";
import { createThrottle, defaultSleep, type Throttle } from "./throttle";
import {
  GHL_API_VERSION,
  GHL_DEFAULT_BASE_URL,
  GhlAuthError,
  GhlRateLimitError,
  GhlRequestError,
  type GhlContact,
  type GhlContactPage,
  type GhlCustomField,
  type GhlDataType,
  type GhlLocation,
  type GhlMessagePage,
  type GhlModel,
  type GhlNote,
  type GhlOpportunity,
  type GhlOpportunityPage,
  type GhlPipeline,
  type GhlTask,
  type OpportunityInput,
  type UpdateContactInput,
  type UpsertContactInput,
} from "./types";

const RETRY_DELAYS_MS = [500, 1000, 2000];
const DEFAULT_RETRY_AFTER_MS = 10_000;
// Without a deadline a retried call can take 4 x 20 s + 3.5 s of waits = 83.5 s (a create: 20 s), plus a wait for the throttle. The
// worker gives the client its batch deadline, which bounds a call to the deadline + DEADLINE_GRACE_MS: a batch then ends at most 5 s
// after its deadline, inside both the route's 60 s and the job's 180 s lock.
const REQUEST_TIMEOUT_MS = 20_000;
const DEADLINE_GRACE_MS = 5_000;
const MAX_DETAIL_LENGTH = 300;
const MAX_PAGE_SIZE = 100;

const enc = encodeURIComponent;

type Query = Record<string, string | number | undefined>;

// A 2xx answer that lacks what the call needs. The status is the real one (200 or 201).
function need<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new GhlRequestError(200, `unexpected response: no ${what}`);
  return value;
}

// A cursor is opaque to callers: JSON of what GHL needs for the next page.
function decodeCursor(cursor: string | null | undefined): unknown {
  if (cursor === null || cursor === undefined || cursor === "") return undefined;
  try {
    return JSON.parse(cursor);
  } catch {
    throw new Error("invalid GoHighLevel cursor");
  }
}

export function createGhlClient(opts: {
  token: string;
  locationId: string;
  /** Default: the GHL_BASE_URL environment variable (a local mock in tests), else GHL's own address. */
  baseUrl?: string;
  fetchFn?: typeof fetch;
  throttle?: Throttle;
  sleep?: (ms: number) => Promise<void>;
  /** When the caller's batch must stop (epoch milliseconds, as Date.now()). See the head of this file. */
  deadline?: number;
  /** The clock the deadline is read against. Default: Date.now. */
  now?: () => number;
}) {
  const { token, locationId } = opts;
  // A header value cannot hold line breaks or spaces; fetch would refuse it with an error that quotes the value.
  if (!/^[\x21-\x7e]+$/.test(token)) throw new Error("The GoHighLevel token is empty or has characters that cannot be sent");
  // `||`, not `??`: an empty GHL_BASE_URL line in .env.local means "not set". Refused in production (testBase, Task 89).
  const baseUrl = (opts.baseUrl || testBase("GHL_BASE_URL") || GHL_DEFAULT_BASE_URL).replace(/\/+$/, "");
  const fetchFn = opts.fetchFn ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const sleep = opts.sleep ?? defaultSleep;
  const throttle = opts.throttle ?? createThrottle({ sleep });
  const { deadline } = opts;
  const now = opts.now ?? Date.now;
  const loc = enc(locationId);

  // Text from GHL that may end up in an error: without the token (alone or as "Bearer <token>"), then cut to a sensible
  // length (in that order, so a cut can never leave the front of a token behind).
  const clean = (text: string) => text.replaceAll(`Bearer ${token}`, "[redacted]").replaceAll(token, "[redacted]").slice(0, MAX_DETAIL_LENGTH);

  // GHL's error message and error code, both cleaned.
  function describe(body: unknown): { detail: string; code?: string } {
    if (typeof body !== "object" || body === null) return { detail: "" };
    const { message, error, code } = body as Record<string, unknown>;
    const text = Array.isArray(message) ? message.filter((m) => typeof m === "string").join("; ") : typeof message === "string" ? message : "";
    const ghlCode = typeof error === "string" ? error : typeof code === "string" ? code : undefined;
    return { detail: clean(text), code: ghlCode === undefined ? undefined : clean(ghlCode) };
  }

  function retryAfterMs(res: Response): number {
    const raw = res.headers.get("Retry-After");
    const seconds = raw === null || raw.trim() === "" ? NaN : Number(raw);
    return Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds * 1000) : DEFAULT_RETRY_AFTER_MS;
  }

  async function read<T>(res: Response): Promise<T> {
    const text = await res.text().catch(() => "");
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      if (res.ok) throw new GhlRequestError(res.status, "the response was not JSON");
    }
    if (res.ok) return (body ?? {}) as T;
    const { detail, code } = describe(body);
    if (res.status === 401 || res.status === 403) throw new GhlAuthError(res.status, detail);
    if (res.status === 429) throw new GhlRateLimitError(retryAfterMs(res));
    throw new GhlRequestError(res.status, detail, code);
  }

  // `retry`: whether a 5xx, network error or timeout is tried again. Default: a GET only; a call that changes GHL
  // opts in only when repeating it gives the same result.
  async function request<T>(
    method: string,
    path: string,
    { query, body, retry = method === "GET" }: { query?: Query; body?: unknown; retry?: boolean } = {},
  ): Promise<T> {
    const url = new URL(baseUrl + path);
    for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined) url.searchParams.set(key, String(value));
    const headers = new Headers({ Authorization: `Bearer ${token}`, Version: GHL_API_VERSION, Accept: "application/json" });
    if (body !== undefined) headers.set("Content-Type", "application/json");
    const payload = body === undefined ? undefined : JSON.stringify(body);

    // Whether a failed attempt is tried again: the call allows it, there is a try left, and its wait ends before the deadline.
    const mayRetry = (attempt: number) =>
      retry && attempt < RETRY_DELAYS_MS.length && (deadline === undefined || now() + RETRY_DELAYS_MS[attempt]! < deadline);

    for (let attempt = 0; ; attempt++) {
      await throttle.take(); // retries count against the limit too
      // Checked after the throttle, which can make a call wait for seconds.
      const timeoutMs = deadline === undefined ? REQUEST_TIMEOUT_MS : Math.min(REQUEST_TIMEOUT_MS, deadline + DEADLINE_GRACE_MS - now());
      if (timeoutMs <= 0) throw new GhlRequestError(0, "not sent: the run's time is up", undefined, true); // never sent: safe to make again
      let res: Response;
      try {
        res = await fetchFn(url.href, { method, headers, body: payload, signal: AbortSignal.timeout(timeoutMs) });
      } catch {
        // Nothing of the error is kept: a network error can quote the request it failed to send.
        if (mayRetry(attempt)) {
          await sleep(RETRY_DELAYS_MS[attempt]!);
          continue;
        }
        throw new GhlRequestError(0, "could not reach GoHighLevel", undefined, retry); // sent, then lost: safe to make again only if repeating gives the same result
      }
      if (res.status >= 500 && mayRetry(attempt)) {
        await res.body?.cancel().catch(() => {}); // free the connection before trying again
        await sleep(RETRY_DELAYS_MS[attempt]!);
        continue;
      }
      return read<T>(res);
    }
  }

  const pageSize = (limit: number) => Math.min(Math.max(1, Math.floor(limit)), MAX_PAGE_SIZE);

  return {
    // GET /locations/:locationId -> { location: { id, name, timezone, ... } }
    // docs: ghl/locations/get-location. PIT scope locations.readonly. A token for another location answers 401 or 403.
    async getLocation(): Promise<GhlLocation> {
      const r = await request<{ location?: GhlLocation }>("GET", `/locations/${loc}`);
      return need(r.location, "location");
    },

    // GET /locations/:locationId/customFields?model=contact|opportunity -> { customFields: [{ id, name, fieldKey, dataType, model, picklistOptions }] }
    // docs: ghl/locations/get-custom-fields
    async listCustomFields(model: GhlModel): Promise<GhlCustomField[]> {
      const r = await request<{ customFields?: GhlCustomField[] }>("GET", `/locations/${loc}/customFields`, { query: { model } });
      return r.customFields ?? [];
    },

    // POST /locations/:locationId/customFields { name, dataType, model, options } -> { customField: { id, ... } }
    // docs: ghl/locations/create-custom-field. The live docs do not list `options`; it is the long-standing field for the
    // choices of SINGLE_OPTIONS and MULTIPLE_OPTIONS, and the response returns them as picklistOptions.
    async createCustomField(input: { name: string; dataType: GhlDataType; model: GhlModel; options?: readonly string[] }): Promise<GhlCustomField> {
      const { options, ...rest } = input;
      const body = options && options.length > 0 ? { ...rest, options } : rest;
      const r = await request<{ customField?: GhlCustomField }>("POST", `/locations/${loc}/customFields`, { body });
      return need(r.customField, "customField");
    },

    // POST /contacts/upsert { locationId, email, phone, firstName, lastName, companyName, source, customFields: [{ id, fieldValue }] }
    //   -> { new, contact: { id, ... }, traceId }. docs: ghl/contacts/upsert-contact. GHL matches by email, then phone,
    //   following the location's "allow duplicate contact" setting.
    // Tags are never sent: the upsert overwrites a contact's tags, and the export only ever adds them (addContactTags).
    async upsertContact(input: UpsertContactInput): Promise<{ id: string; isNew: boolean }> {
      const body: Record<string, unknown> = { ...input, locationId };
      delete body.tags; // the type leaves tags out; this covers a caller that casts around it
      const r = await request<{ new?: boolean; contact?: GhlContact }>("POST", "/contacts/upsert", { body, retry: true });
      return { id: need(r.contact?.id, "contact id"), isNew: r.new === true };
    },

    // GET /contacts/:contactId -> { contact: { id, name, email, phone, locationId, ... } }. docs: ghl/contacts/get-contact.
    // A missing contact is a GhlRequestError with status 404 (the page does not list the status; 404 is what GHL answers).
    async getContact(id: string): Promise<GhlContact> {
      const r = await request<{ contact?: GhlContact }>("GET", `/contacts/${enc(id)}`);
      return need(r.contact, "contact");
    },

    // PUT /contacts/:contactId { firstName, lastName, email, phone, source, customFields: [{ id, fieldValue }] } -> { succeeded, contact }
    // docs: ghl/contacts/update-contact (v3). The body has no companyName and no locationId (GHL refuses properties it does not
    // know, so neither is sent) and `tags` would overwrite the contact's tags (never sent; use addContactTags). A missing
    // contact answers 404 (GhlRequestError, status 404).
    async updateContact(id: string, input: UpdateContactInput): Promise<void> {
      const body: Record<string, unknown> = { ...input };
      for (const key of ["tags", "companyName", "locationId"]) delete body[key]; // the type leaves them out; this covers a caller that casts around it
      await request("PUT", `/contacts/${enc(id)}`, { body, retry: true });
    },

    // POST /contacts/:contactId/tags { tags } -> { tags } (all the contact's tags). Adds only; GHL has a separate call to remove.
    // docs: ghl/contacts/add-tags. Sends nothing when there are no tags.
    async addContactTags(contactId: string, tags: string[]): Promise<void> {
      if (tags.length === 0) return;
      await request("POST", `/contacts/${enc(contactId)}/tags`, { body: { tags }, retry: true });
    },

    // POST /contacts/search { locationId, pageLimit, searchAfter } -> { contacts: [{ id, ..., searchAfter }], total }
    // docs: ghl/contacts/search-contacts-advanced. The docs show no body schema; these names are from GHL's own OpenAPI
    // file and its issue tracker. `searchAfter` is the array a contact carries in the previous page's last contact.
    async searchContacts({ startAfterId, limit }: { startAfterId?: string | null; limit: number }): Promise<GhlContactPage> {
      const size = pageSize(limit);
      const after = decodeCursor(startAfterId);
      if (after !== undefined && (!Array.isArray(after) || after.length === 0)) throw new Error("invalid GoHighLevel cursor");
      const r = await request<{ contacts?: GhlContact[]; total?: number }>("POST", "/contacts/search", {
        body: { locationId, pageLimit: size, ...(after ? { searchAfter: after } : {}) },
        retry: true, // a search only reads
      });
      const contacts = r.contacts ?? [];
      let next: string | null = null;
      if (contacts.length >= size) {
        const cursor = contacts[contacts.length - 1]!.searchAfter;
        if (!Array.isArray(cursor) || cursor.length === 0) throw new GhlRequestError(200, "unexpected response: no pagination cursor");
        next = JSON.stringify(cursor);
        if (next === startAfterId) throw new GhlRequestError(200, "pagination did not advance");
      }
      return { contacts, total: r.total ?? contacts.length, nextStartAfterId: next };
    },

    // GET /opportunities/pipelines?locationId= -> { pipelines: [{ id, name, stages: [{ id, name, position }] }] }
    // docs: ghl/opportunities/get-pipelines
    async listPipelines(): Promise<GhlPipeline[]> {
      const r = await request<{ pipelines?: GhlPipeline[] }>("GET", "/opportunities/pipelines", { query: { locationId } });
      return r.pipelines ?? [];
    },

    // POST /opportunities/pipelines { locationId, name, stages: [{ name, position }] } -> the pipeline { id, name, stages }
    // docs: ghl/opportunities/create-pipeline (new in 2026). Names are unique per location (case-insensitive) and stage
    // names per pipeline. There is deliberately no update or delete here: an update replaces all stages and a delete
    // removes the pipeline's opportunities.
    async createPipeline(input: { name: string; stages: { name: string }[] }): Promise<GhlPipeline> {
      const stages = input.stages.map((stage, position) => ({ name: stage.name, position }));
      const r = await request<GhlPipeline & { pipeline?: GhlPipeline }>("POST", "/opportunities/pipelines", {
        body: { name: input.name, locationId, stages },
      });
      const pipeline = r.pipeline ?? r;
      need(pipeline.id, "pipeline id");
      return pipeline;
    },

    // POST /opportunities/ { locationId, pipelineId, pipelineStageId, contactId, name, status, monetaryValue, customFields: [{ id, fieldValue }] } -> { opportunity: { id, ... } }
    // docs: ghl/opportunities/create-opportunity. contactId is required by GHL. monetaryValue is in dollars, not cents.
    async createOpportunity(input: OpportunityInput): Promise<GhlOpportunity> {
      const r = await request<{ opportunity?: GhlOpportunity }>("POST", "/opportunities/", { body: { ...input, locationId } });
      return need(r.opportunity, "opportunity");
    },

    // GET /opportunities/:id -> { opportunity: { id, name, ... } }. docs: ghl/opportunities/get-opportunity. A missing one is a 404.
    async getOpportunity(id: string): Promise<GhlOpportunity> {
      const r = await request<{ opportunity?: GhlOpportunity }>("GET", `/opportunities/${enc(id)}`);
      return need(r.opportunity, "opportunity");
    },

    // PUT /opportunities/:id { pipelineId, pipelineStageId, name, status, monetaryValue, customFields: [{ id, fieldValue }] } -> { opportunity }
    // docs: ghl/opportunities/update-opportunity. The contact and the location cannot be changed.
    async updateOpportunity(id: string, input: Partial<Omit<OpportunityInput, "contactId">>): Promise<GhlOpportunity> {
      const r = await request<{ opportunity?: GhlOpportunity }>("PUT", `/opportunities/${enc(id)}`, { body: input, retry: true });
      return need(r.opportunity, "opportunity");
    },

    // GET /opportunities/search?locationId=&limit=&status=all&startAfter=&startAfterId= -> { opportunities, meta: { total, startAfter, startAfterId } }
    // docs: ghl/opportunities/search-opportunity. The next page needs meta.startAfter and meta.startAfterId together.
    // `contactId` (optional, listed on the same page, camelCase like locationId) limits the search to one contact's opportunities.
    async searchOpportunities({
      startAfterId,
      limit,
      contactId,
    }: {
      startAfterId?: string | null;
      limit: number;
      contactId?: string;
    }): Promise<GhlOpportunityPage> {
      const size = pageSize(limit);
      const after = decodeCursor(startAfterId) as { startAfter?: number | string; startAfterId?: string } | undefined;
      if (after !== undefined && (typeof after !== "object" || after === null || typeof after.startAfterId !== "string")) throw new Error("invalid GoHighLevel cursor");
      const r = await request<{
        opportunities?: GhlOpportunity[];
        meta?: { total?: number; startAfter?: number | string | null; startAfterId?: string | null };
      }>("GET", "/opportunities/search", {
        query: { locationId, limit: size, status: "all", contactId, startAfter: after?.startAfter, startAfterId: after?.startAfterId },
      });
      const opportunities = r.opportunities ?? [];
      let next: string | null = null;
      if (opportunities.length >= size) {
        const meta = r.meta;
        if (!meta?.startAfterId) throw new GhlRequestError(200, "unexpected response: no pagination cursor");
        next = JSON.stringify({ startAfter: meta.startAfter ?? undefined, startAfterId: meta.startAfterId });
        if (next === startAfterId) throw new GhlRequestError(200, "pagination did not advance");
      }
      return { opportunities, total: r.meta?.total ?? opportunities.length, nextStartAfterId: next };
    },

    // POST /contacts/:contactId/tasks { title, body, dueDate (ISO 8601), completed } -> { task: { id, ... } }
    // docs: ghl/contacts/create-task. title, dueDate and completed are required by GHL.
    async createTask(contactId: string, input: { title: string; body?: string; dueDate: string; completed: boolean }): Promise<GhlTask> {
      const r = await request<{ task?: GhlTask }>("POST", `/contacts/${enc(contactId)}/tasks`, { body: input });
      return need(r.task, "task");
    },

    // GET /contacts/:contactId/tasks/:taskId -> { task }. docs: ghl/contacts/get-task. A missing one is a 404.
    async getTask(contactId: string, taskId: string): Promise<GhlTask> {
      const r = await request<{ task?: GhlTask }>("GET", `/contacts/${enc(contactId)}/tasks/${enc(taskId)}`);
      return need(r.task, "task");
    },

    // PUT /contacts/:contactId/tasks/:taskId { title, body, dueDate, completed, assignedTo (all optional) } -> { task }
    // docs: ghl/contacts/update-task
    async updateTask(contactId: string, taskId: string, input: { title?: string; dueDate?: string; completed?: boolean }): Promise<GhlTask> {
      const r = await request<{ task?: GhlTask }>("PUT", `/contacts/${enc(contactId)}/tasks/${enc(taskId)}`, { body: input, retry: true });
      return need(r.task, "task");
    },

    // GET /contacts/:contactId/tasks -> { tasks: [{ id, title, body, dueDate, completed, contactId }] } (no paging)
    // docs: ghl/contacts/get-all-tasks
    async listTasks(contactId: string): Promise<GhlTask[]> {
      const r = await request<{ tasks?: GhlTask[] }>("GET", `/contacts/${enc(contactId)}/tasks`);
      return r.tasks ?? [];
    },

    // POST /contacts/:contactId/notes { body } -> { note: { id, body, contactId, dateAdded } }
    // docs: ghl/contacts/create-note. Reads the note whether GHL wraps it or not (the docs page and the OpenAPI file differ).
    async createNote(contactId: string, body: string): Promise<GhlNote> {
      const r = await request<GhlNote & { note?: GhlNote }>("POST", `/contacts/${enc(contactId)}/notes`, { body: { body } });
      const note = r.note ?? r;
      need(note.id, "note id");
      return note;
    },

    // GET /contacts/:contactId/notes/:id -> { note }. docs: ghl/contacts/get-note. A missing one is a 404. Reads the note whether wrapped or not.
    async getNote(contactId: string, noteId: string): Promise<GhlNote> {
      const r = await request<GhlNote & { note?: GhlNote }>("GET", `/contacts/${enc(contactId)}/notes/${enc(noteId)}`);
      const note = r.note ?? r;
      need(note.id, "note id");
      return note;
    },

    // PUT /contacts/:contactId/notes/:id { body } -> { note }. docs: ghl/contacts/update-note (also title, userId, color, pinned; all optional).
    // Reads the note whether GHL wraps it or not, like createNote.
    async updateNote(contactId: string, noteId: string, body: string): Promise<GhlNote> {
      const r = await request<GhlNote & { note?: GhlNote }>("PUT", `/contacts/${enc(contactId)}/notes/${enc(noteId)}`, { body: { body }, retry: true });
      const note = r.note ?? r;
      need(note.id, "note id");
      return note;
    },

    // POST /conversations/messages { type: "SMS", contactId, message, status, toNumber } -> { conversationId, messageId }
    // docs: ghl/conversations/send-a-new-message (v3; task-70-verify.md rows 1-13, EN132). Scope conversations/message.write. The v3 schema
    // marks `status` required (enum delivered, failed, pending, read; row 4): a text still to go is "pending" [A]. `toNumber` is the number
    // the send gate checked, so a GHL contact whose own phone differs is never texted at another number. Tried once, like the other creates:
    // GHL documents no idempotency key (row 13), so a lost answer may have sent it, and it is never sent again.
    async sendSms(input: { contactId: string; message: string; toNumber?: string }): Promise<{ messageId: string }> {
      const body = { type: "SMS", contactId: input.contactId, message: input.message, status: "pending", ...(input.toNumber ? { toNumber: input.toNumber } : {}) };
      const r = await request<{ messageId?: string }>("POST", "/conversations/messages", { body });
      return { messageId: need(r.messageId, "messageId") };
    },

    // GET /conversations/messages/export?locationId=&channel=SMS&sortBy=createdAt&sortOrder=asc&limit=&startDate=&cursor=
    //   -> { messages: [{ id, contactId, body, direction, status, dateAdded, from, to, ... }], nextCursor, total }
    // docs: ghl/conversations/export-messages-by-location (row 37). Scope conversations/message.readonly. limit 10 to 1000; the next page
    // needs nextCursor within 2 minutes. The date format is not documented (row 38): ISO 8601 is sent [A]. No direction filter: the
    // caller keeps the inbound ones.
    async exportMessages({ startDate, cursor, limit }: { startDate: string; cursor?: string | null; limit: number }): Promise<GhlMessagePage> {
      const size = Math.min(Math.max(10, Math.floor(limit)), 1000);
      const r = await request<{ messages?: GhlMessagePage["messages"]; nextCursor?: string | null }>("GET", "/conversations/messages/export", {
        query: { locationId, channel: "SMS", sortBy: "createdAt", sortOrder: "asc", limit: size, startDate, cursor: cursor ?? undefined },
      });
      const messages = r.messages ?? [];
      const next = typeof r.nextCursor === "string" && r.nextCursor !== "" && messages.length > 0 ? r.nextCursor : null;
      if (next !== null && next === cursor) throw new GhlRequestError(200, "pagination did not advance");
      return { messages, nextCursor: next };
    },

    // GET /contacts/:contactId/notes -> { notes: [{ id, body, userId, dateAdded, contactId }] } (no paging)
    // docs: ghl/contacts/get-all-notes
    async listNotes(contactId: string): Promise<GhlNote[]> {
      const r = await request<{ notes?: GhlNote[] }>("GET", `/contacts/${enc(contactId)}/notes`);
      return r.notes ?? [];
    },
  };
}

export type GhlClient = ReturnType<typeof createGhlClient>;
