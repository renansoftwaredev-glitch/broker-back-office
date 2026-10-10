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
// Every request needs `Authorization: Bearer <token>` and `Version: v3` (written out here, not imported: a change of the client's
// header must be made on purpose). The mock keeps what it was sent in memory: `hits` (path and token), `calls` (everything) and `contacts`.
import { createServer, type IncomingMessage, type Server } from "node:http";
import { GHL_MOCK_PORT } from "./app-url"; // GHL_MOCK_PORT from the environment, default 4599

export const GHL_MOCK_URL = `http://127.0.0.1:${GHL_MOCK_PORT}`;

export type MockCall = { method: string; path: string; body: unknown };
export type MockContact = { id: string; email?: string; phone?: string; tags: string[] };
export type MockGhl = {
  server: Server;
  hits: { path: string; authorization: string | undefined }[];
  /** Every request that passed the header check, in order, with its JSON body (undefined when it had none). */
  calls: MockCall[];
  /** The contacts GHL holds, by id. */
  contacts: Map<string, MockContact>;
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
      send(404, { message: "not found" });
    } catch {
      send(400, { message: "bad request" });
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(GHL_MOCK_PORT, "127.0.0.1", resolve);
  });
  return { server, hits, calls, contacts, close: () => new Promise((resolve) => server.close(() => resolve())) };
}
