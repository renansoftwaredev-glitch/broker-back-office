// A stand-in for the GHL API in the e2e tests, so that no request goes to GHL: the dev server that Playwright starts is given
// GHL_BASE_URL = GHL_MOCK_URL (playwright.config.ts), and a spec starts this server on that address (one spec at a time: workers is 1).
//
// It answers what a contacts-only export and a connection check call, with the paths, bodies and answers of the GHL v3 API as
// src/lib/ghl/client.ts uses them, and 404 for any other path, so a wrong path in the client fails the test that goes through it:
//   GET  /locations/:id                         the location (a connection check)
//   GET  /locations/:id/customFields?model=     the custom fields made so far
//   POST /locations/:id/customFields            makes a custom field
//   POST /contacts/upsert                       matches a contact by email, then phone, else makes one
//   PUT  /contacts/:id                          updates a contact (404 when it does not exist)
//   POST /contacts/:id/tags                     adds tags to a contact (404 when it does not exist)
//   GET  /contacts/:id                          a contact with its do-not-disturb fields (404 when it does not exist; engine Task 70)
//   POST /conversations/messages                sends a text: the v3 body exactly (type SMS, contactId, status, message; EN132)
//   GET  /conversations/messages/export         the location's texts (`texts`), oldest first from startDate, in pages with a cursor
// `fail` (engine Task 70) answers the next requests whose "METHOD /path" matches with a status, or drops the connection ("drop").
// Every request needs `Authorization: Bearer <token>` and `Version: v3` (written out here, not imported: a change of the client's
// header must be made on purpose). The mock keeps what it was sent in memory: `hits` (path and token), `calls` (everything) and `contacts`.
import { createServer, type IncomingMessage, type Server } from "node:http";
import { GHL_MOCK_PORT } from "./app-url"; // GHL_MOCK_PORT from the environment, default 4599

export const GHL_MOCK_URL = `http://127.0.0.1:${GHL_MOCK_PORT}`;

export type MockCall = { method: string; path: string; body: unknown };
export type MockContact = {
  id: string;
  email?: string;
  phone?: string;
  firstName?: string;
  tags: string[];
  dnd?: boolean;
  dndSettings?: Record<string, { status: string }>;
};
/** A text of the location as the export lists it (task-70-verify.md row 37). */
export type MockText = { id: string; contactId: string; body: string; direction: "inbound" | "outbound"; dateAdded: string; from: string; to: string; status?: string };
export type MockFailure = { match: RegExp; status: number | "drop"; body?: unknown };
export type MockGhl = {
  server: Server;
  hits: { path: string; authorization: string | undefined }[];
  /** Every request that passed the header check, in order, with its JSON body (undefined when it had none). */
  calls: MockCall[];
  /** The contacts GHL holds, by id. */
  contacts: Map<string, MockContact>;
  /** The texts sent through POST /conversations/messages, in order, with GHL's message id. */
  sent: { messageId: string; contactId: string; message: string; toNumber?: string }[];
  /** The location's texts the export lists; a sent text is added as outbound. */
  texts: MockText[];
  /** Answers for the next matching requests, used once each, in order. */
  fail: MockFailure[];
  close: () => Promise<void>;
};

type CustomField = { id: string; name: string; dataType: string; model: string; picklistOptions?: string[] };

const text = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined);

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw === "" ? undefined : JSON.parse(raw);
}

export async function startMockGhl(locationName = "E2E Mock Location"): Promise<MockGhl> {
  const hits: MockGhl["hits"] = [];
  const calls: MockCall[] = [];
  const contacts = new Map<string, MockContact>();
  const customFields: CustomField[] = [];
  const sent: MockGhl["sent"] = [];
  const texts: MockText[] = [];
  const fail: MockFailure[] = [];
  let nextId = 1;

  const server = createServer(async (request, response) => {
    const send = (status: number, body: unknown) => {
      response.statusCode = status;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(body));
    };
    try {
      const { pathname, searchParams } = new URL(request.url ?? "/", GHL_MOCK_URL);
      const method = request.method ?? "GET";
      hits.push({ path: pathname, authorization: request.headers.authorization });
      if (!/^Bearer \S+$/.test(request.headers.authorization ?? "")) return send(401, { message: "Unauthorized" });
      if (request.headers.version !== "v3") return send(400, { message: "Version header missing or not v3" });
      const body = (await readJson(request)) as Record<string, unknown> | undefined;
      calls.push({ method, path: pathname + (searchParams.size > 0 ? `?${searchParams}` : ""), body });
      const route = (verb: string, pattern: RegExp) => (method === verb ? pattern.exec(pathname) : null);
      const failure = fail.findIndex((f) => f.match.test(`${method} ${pathname}`));
      if (failure >= 0) {
        const [f] = fail.splice(failure, 1);
        if (f!.status === "drop") return void request.socket.destroy(); // the answer is lost
        return send(f!.status, f!.body ?? { message: "mock failure" });
      }

      let match;
      if ((match = route("GET", /^\/locations\/([^/]+)$/))) {
        return send(200, { location: { id: decodeURIComponent(match[1]!), name: locationName } });
      }
      if ((match = route("GET", /^\/locations\/([^/]+)\/customFields$/))) {
        return send(200, { customFields: customFields.filter((field) => field.model === searchParams.get("model")) });
      }
      if ((match = route("POST", /^\/locations\/([^/]+)\/customFields$/))) {
        const name = text(body?.name);
        const dataType = text(body?.dataType);
        const model = text(body?.model);
        if (!name || !dataType || !model) return send(422, { message: "name, dataType and model are required" });
        const options = Array.isArray(body?.options) ? body.options.filter((o): o is string => typeof o === "string") : undefined;
        const field: CustomField = { id: `field-${nextId++}`, name, dataType, model, ...(options ? { picklistOptions: options } : {}) };
        customFields.push(field);
        return send(201, { customField: field });
      }
      if (route("POST", /^\/contacts\/upsert$/)) {
        const email = text(body?.email)?.toLowerCase();
        const phone = text(body?.phone);
        if (!text(body?.locationId)) return send(422, { message: "locationId is required" });
        if (!email && !phone) return send(422, { message: "email or phone is required" });
        const found = [...contacts.values()].find((c) => (email && c.email === email) || (!email && phone && c.phone === phone));
        const contact = found ?? { id: `contact-${nextId++}`, tags: [] };
        contact.email = email ?? contact.email;
        contact.phone = phone ?? contact.phone;
        contact.firstName = text(body?.firstName) ?? contact.firstName;
        contacts.set(contact.id, contact);
        return send(found ? 200 : 201, { new: !found, contact: { id: contact.id, email: contact.email, phone: contact.phone }, traceId: "mock" });
      }
      if ((match = route("PUT", /^\/contacts\/([^/]+)$/))) {
        const contact = contacts.get(decodeURIComponent(match[1]!));
        if (!contact) return send(404, { message: "Contact not found" });
        contact.email = text(body?.email)?.toLowerCase() ?? contact.email;
        contact.phone = text(body?.phone) ?? contact.phone;
        return send(200, { succeeded: true, contact: { id: contact.id, email: contact.email, phone: contact.phone } });
      }
      if ((match = route("POST", /^\/contacts\/([^/]+)\/tags$/))) {
        const contact = contacts.get(decodeURIComponent(match[1]!));
        if (!contact) return send(404, { message: "Contact not found" });
        if (!Array.isArray(body?.tags) || body.tags.some((tag) => typeof tag !== "string")) return send(422, { message: "tags must be a list of strings" });
        contact.tags = [...new Set([...contact.tags, ...(body.tags as string[])])];
        return send(201, { tags: contact.tags });
      }
      if ((match = route("GET", /^\/contacts\/([^/]+)$/))) {
        const contact = contacts.get(decodeURIComponent(match[1]!));
        if (!contact) return send(404, { message: "Contact not found" });
        return send(200, { contact });
      }
      if (route("POST", /^\/conversations\/messages$/)) {
        // the v3 schema (task-70-verify.md rows 3-5, EN132): type, contactId and status are required; message is the text
        const keys = Object.keys(body ?? {}).sort().join(",");
        if (!["contactId,message,status,type", "contactId,message,status,toNumber,type"].includes(keys)) return send(400, { message: `unexpected fields: ${keys}` });
        if (body?.type !== "SMS" || !["delivered", "failed", "pending", "read"].includes(String(body?.status))) return send(400, { message: "type and status" });
        const contact = contacts.get(String(body?.contactId));
        if (!contact) return send(400, { message: "Contact not found" });
        if (typeof body?.message !== "string" || body.message === "") return send(400, { message: "message is required" });
        const messageId = `msg-${nextId++}`;
        const toNumber = text(body?.toNumber);
        sent.push({ messageId, contactId: contact.id, message: body.message, ...(toNumber ? { toNumber } : {}) });
        texts.push({ id: messageId, contactId: contact.id, body: body.message, direction: "outbound", dateAdded: new Date().toISOString(), from: "+13125550100", to: toNumber ?? contact.phone ?? "" });
        return send(200, { conversationId: `conv-${contact.id}`, messageId });
      }
      if (route("GET", /^\/conversations\/messages\/export$/)) {
        if (!searchParams.get("locationId")) return send(422, { message: "locationId is required" });
        if (searchParams.get("channel") !== "SMS") return send(422, { message: "channel" });
        const limit = Number(searchParams.get("limit") ?? 100);
        if (!Number.isInteger(limit) || limit < 10 || limit > 1000) return send(422, { message: "limit must be 10 to 1000" });
        // the date format is not documented (row 38): this mock takes ISO 8601 or Unix milliseconds [A]
        const raw = searchParams.get("startDate");
        const start = raw === null ? 0 : /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
        if (!Number.isFinite(start)) return send(422, { message: "startDate" });
        const listed = texts.filter((t) => Date.parse(t.dateAdded) >= start).sort((a, b) => Date.parse(a.dateAdded) - Date.parse(b.dateAdded));
        const from = Number(searchParams.get("cursor") ?? 0);
        const page = listed.slice(from, from + limit);
        return send(200, { messages: page, nextCursor: from + limit < listed.length ? String(from + limit) : null, total: listed.length });
      }
      send(404, { message: "not found" });
    } catch {
      send(400, { message: "bad request" });
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(GHL_MOCK_PORT, "127.0.0.1", resolve);
  });
  return { server, hits, calls, contacts, sent, texts, fail, close: () => new Promise((resolve) => server.close(() => resolve())) };
}
