// What the GHL (HighLevel) API client takes and returns. Only the fields the sync reads or writes are named;
// anything else GHL sends is ignored. Endpoint notes live next to each method in client.ts.

export const GHL_API_VERSION = "v3";
export const GHL_DEFAULT_BASE_URL = "https://services.leadconnectorhq.com";

// ---------------------------------------------------------------- errors
// Three separate classes, not a hierarchy: a catch for one kind of failure must not catch another.
// None of them carries the request, the token or the response body; only the status and GHL's own error text.

/** 401 or 403: GHL does not accept the token (revoked, wrong location, missing scope). */
export class GhlAuthError extends Error {
  constructor(
    readonly status: number,
    detail = "",
  ) {
    super(`GoHighLevel rejected the token (HTTP ${status})${detail ? `: ${detail}` : ""}`);
    this.name = "GhlAuthError";
  }
}

/** 429: too many requests. `retryAfterMs` is GHL's Retry-After in milliseconds (10 000 when GHL gave none). */
export class GhlRateLimitError extends Error {
  constructor(readonly retryAfterMs: number) {
    super(`GoHighLevel rate limit reached; retry after ${Math.ceil(retryAfterMs / 1000)} s`);
    this.name = "GhlRateLimitError";
  }
}

/**
 * Any other failure. `status` is the HTTP status, or 0 when GHL could not be reached.
 * `repeatable` (set by the client on a status 0 failure only): making the call again is safe, because it was never sent ("not sent: the
 * run's time is up") or it gives the same result when repeated (a read, an upsert, a PUT, a tag add). A create that was sent and then
 * aborted is not repeatable: GHL may have made the record (ruling 35).
 */
export class GhlRequestError extends Error {
  constructor(
    readonly status: number,
    detail = "",
    readonly ghlCode?: string,
    readonly repeatable = false,
  ) {
    super(`GoHighLevel request failed (${status ? `HTTP ${status}` : "no response"})${detail ? `: ${detail}` : ""}`);
    this.name = "GhlRequestError";
  }
}

// ---------------------------------------------------------------- shapes

export type GhlModel = "contact" | "opportunity";

export type GhlDataType =
  | "TEXT"
  | "LARGE_TEXT"
  | "NUMERICAL"
  | "PHONE"
  | "MONETORY" // GoHighLevel's spelling
  | "CHECKBOX"
  | "SINGLE_OPTIONS"
  | "MULTIPLE_OPTIONS"
  | "FLOAT"
  | "TIME"
  | "DATE"
  | "TEXTBOX_LIST";

export type GhlLocation = { id: string; name: string; timezone?: string | null };

export type GhlCustomField = {
  id: string;
  name: string;
  fieldKey?: string;
  /** A GHL type this code may not know (the list is longer than GhlDataType), hence string. */
  dataType: string;
  model?: string;
  picklistOptions?: string[];
};

/** A custom field value on the way in. A multi-select value is an array of the chosen options. */
export type GhlFieldValue = string | number | boolean | string[];

/** One custom field value on the way in. GHL's v3 docs name the value `fieldValue` (the older 2021-07-28 API called it `field_value`). */
export type GhlCustomFieldInput = { id: string; fieldValue: GhlFieldValue };

/** What upsertContact accepts. `tags` is left out on purpose: GHL's upsert overwrites a contact's tags; use addContactTags. */
export type UpsertContactInput = {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  companyName?: string | null;
  source?: string | null;
  customFields?: GhlCustomFieldInput[];
};

/** What updateContact accepts: the upsert's fields except companyName (the update endpoint has no such property). */
export type UpdateContactInput = Omit<UpsertContactInput, "companyName">;

export type GhlDndChannel = "Call" | "Email" | "SMS" | "WhatsApp" | "GMB" | "FB";

export type GhlContact = {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  companyName?: string | null;
  source?: string | null;
  tags?: string[];
  /** On the way out a value is under `value` (on the way in it is `fieldValue`). */
  customFields?: { id: string; value?: unknown }[];
  /** "Do not disturb" for every channel. */
  dnd?: boolean;
  /** Per channel; a status of "active" or "permanent" means do not disturb (task-70-verify.md row 15). */
  dndSettings?: Partial<Record<GhlDndChannel, { status?: string; message?: string; code?: string }>>;
  dateAdded?: string;
  /** The cursor GHL sorts this contact by; searchContacts turns the last one into the next page's cursor. */
  searchAfter?: unknown[];
};

/** Whether GHL says do not disturb for this channel: on the whole contact (`dnd`), or the channel's status "active" or "permanent". */
export const dndOn = (contact: Pick<GhlContact, "dnd" | "dndSettings">, channel: GhlDndChannel): boolean =>
  contact.dnd === true || ["active", "permanent"].includes(contact.dndSettings?.[channel]?.status ?? "");

/** GHL's do-not-disturb for texts (the pre-send read of engine Task 70). */
export const smsDndOn = (contact: Pick<GhlContact, "dnd" | "dndSettings">): boolean => dndOn(contact, "SMS");

export type GhlStage = { id: string; name: string; position?: number };
export type GhlPipeline = { id: string; name: string; stages: GhlStage[] };

export type OpportunityStatus = "open" | "won" | "lost" | "abandoned";

export type OpportunityInput = {
  pipelineId: string;
  pipelineStageId?: string;
  contactId: string;
  name: string;
  status: OpportunityStatus;
  monetaryValue?: number;
  customFields?: GhlCustomFieldInput[];
};

export type GhlOpportunity = {
  id: string;
  name?: string;
  status?: string;
  monetaryValue?: number | null;
  pipelineId?: string;
  pipelineStageId?: string;
  contactId?: string;
  contact?: { id?: string };
  createdAt?: string;
  updatedAt?: string;
};

export type GhlTask = { id: string; title: string; body?: string | null; dueDate?: string | null; completed?: boolean; contactId?: string };
export type GhlNote = { id: string; body: string; contactId?: string; userId?: string; dateAdded?: string };

// One page of search results. `nextStartAfterId` is null on the last page; otherwise it is an opaque cursor to pass back
// as `startAfterId` (it is not a GHL id: GHL pages contacts by an array and opportunities by a time plus an id).
export type GhlContactPage = { contacts: GhlContact[]; total: number; nextStartAfterId: string | null };
export type GhlOpportunityPage = { opportunities: GhlOpportunity[]; total: number; nextStartAfterId: string | null };

/** One message of the location's export (GET /conversations/messages/export). Only the fields the inbound poll reads are named. */
export type GhlExportMessage = {
  id: string;
  contactId?: string;
  body?: string | null;
  /** "inbound" (the contact wrote) or "outbound". */
  direction?: string;
  status?: string;
  dateAdded?: string;
  from?: string | null;
  to?: string | null;
};
/** One page of the export. `nextCursor` is null on the last page; GHL keeps it valid for 2 minutes from the last request. */
export type GhlMessagePage = { messages: GhlExportMessage[]; nextCursor: string | null };
