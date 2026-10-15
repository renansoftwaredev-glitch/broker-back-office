// A stand-in for the parts of Calendly's API the app uses (engine Task 48), so that no request goes to Calendly. The app reads
// CALENDLY_BASE_URL at call time and puts Calendly's own paths after it (src/lib/connectors/calendly/client.ts). Shapes as the OpenAPI
// file records them (developer.calendly.com/openapi/calendly-api.yaml, read 2026-10-15):
//   GET    /users/me                                  { resource: { uri, current_organization } }
//   POST   /webhook_subscriptions                     201 { resource: { uri, callback_url, state, scope, ... } }; 409 when one with this
//                                                     address exists for the user; 403 for an account on the Free plan
//   GET    /webhook_subscriptions?organization&user&scope   { collection: [...], pagination }
//   GET    /webhook_subscriptions/{uuid}              { resource: { ..., state } } (the daily check); 404 when it is not there
//   DELETE /webhook_subscriptions/{uuid}              204; 404 when it is not there
// Every call needs "Authorization: Bearer <an account's token>" (401 otherwise). URIs are Calendly's own (https://api.calendly.com/...).
// `deliver` signs an invitee event the way Calendly does (t.body, HMAC-SHA256, hex) with the subscription's own signing key.
// Integration tests: port 0; E2E: a fixed port the app was started with.
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

const API = "https://api.calendly.com";
export type MockSubscription = { uuid: string; uri: string; callback_url: string; events: string[]; scope: string; organization: string; user: string; signing_key: string | null; state: "active" | "disabled" };
export type MockCalendlyAccount = { token: string; user: string; organization: string; paid: boolean; webhooks: MockSubscription[] };
export type CalendlyMock = {
  url: string;
  accounts: Map<string, MockCalendlyAccount>;
  requests: { method: string; path: string; token: string | null }[];
  /** a status the next request answers with, whatever it is */
  failNext: number[];
  addAccount(opts?: { paid?: boolean }): MockCalendlyAccount;
  /** An invitee event as Calendly posts it to the account's webhook, signed with its signing key (or `key`) at `t` (or now). */
  deliver(account: MockCalendlyAccount, event: "invitee.created" | "invitee.canceled", invitee: MockInvitee, opts?: { t?: number; key?: string }): { raw: string; headers: Record<string, string> };
  close(): Promise<void>;
};
export type MockInvitee = {
  uri?: string;
  name?: string;
  email?: string;
  text_reminder_number?: string | null;
  start: string;
  end: string;
  event_name?: string;
  rescheduled?: boolean;
  old_invitee?: string | null;
};
export const inviteeUri = () => `${API}/scheduled_events/${randomUUID()}/invitees/${randomUUID()}`;

export async function startCalendlyMock(opts: { port?: number } = {}): Promise<CalendlyMock> {
  const accounts = new Map<string, MockCalendlyAccount>();
  const requests: CalendlyMock["requests"] = [];
  const failNext: number[] = [];

  const send = (res: ServerResponse, status: number, body?: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  const read = async (req: IncomingMessage) => {
    let text = "";
    for await (const chunk of req) {
      text += chunk;
      if (text.length > 65_536) break;
    }
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      return null;
    }
  };
  const view = (w: MockSubscription) => ({
    uri: w.uri,
    callback_url: w.callback_url,
    created_at: "2026-10-15T10:00:00.000000Z",
    updated_at: "2026-10-15T10:00:00.000000Z",
    retry_started_at: null,
    state: w.state,
    events: w.events,
    scope: w.scope,
    organization: w.organization,
    user: w.user,
    group: null,
    creator: w.user,
  });

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://mock");
    const auth = req.headers.authorization ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : null;
    requests.push({ method: req.method ?? "", path: url.pathname, token });
    const fail = failNext.shift();
    if (fail) return send(res, fail, { title: "Mock failure", message: "Mock failure" });
    const account = token ? accounts.get(token) : undefined;
    if (!account) return send(res, 401, { title: "Unauthenticated", message: "The access token is invalid" });

    if (req.method === "GET" && url.pathname === "/users/me") {
      return send(res, 200, { resource: { uri: account.user, name: "Ana Owner", current_organization: account.organization, resource_type: "User" } });
    }
    if (req.method === "POST" && url.pathname === "/webhook_subscriptions") {
      const body = await read(req);
      if (!body || typeof body.url !== "string" || !Array.isArray(body.events) || body.organization !== account.organization || !["user", "organization"].includes(String(body.scope))) {
        return send(res, 400, { title: "Invalid Argument", message: "The supplied parameters are invalid." });
      }
      if (body.scope === "user" && body.user !== account.user) return send(res, 400, { title: "Invalid Argument", message: "user" });
      if (!account.paid) return send(res, 403, { title: "Permission Denied", message: "Please upgrade your Calendly account to Standard" });
      if (account.webhooks.some((w) => w.callback_url === body.url)) return send(res, 409, { title: "Already Exists", message: "Hook with this url already exists" });
      const uuid = randomUUID();
      const w: MockSubscription = {
        uuid,
        uri: `${API}/webhook_subscriptions/${uuid}`,
        callback_url: body.url,
        events: body.events as string[],
        scope: String(body.scope),
        organization: account.organization,
        user: account.user,
        signing_key: typeof body.signing_key === "string" ? body.signing_key : null,
        state: "active",
      };
      account.webhooks.push(w);
      return send(res, 201, { resource: view(w) });
    }
    if (req.method === "GET" && url.pathname === "/webhook_subscriptions") {
      if (url.searchParams.get("organization") !== account.organization || !url.searchParams.get("scope")) return send(res, 400, { title: "Invalid Argument", message: "organization" });
      return send(res, 200, { collection: account.webhooks.map(view), pagination: { count: account.webhooks.length, next_page: null, next_page_token: null } });
    }
    const one = /^\/webhook_subscriptions\/([A-Za-z0-9-]+)$/.exec(url.pathname);
    if (req.method === "GET" && one) {
      const w = account.webhooks.find((x) => x.uuid === one[1]);
      return w ? send(res, 200, { resource: view(w) }) : send(res, 404, { title: "Resource Not Found", message: "The server could not find the requested resource." });
    }
    if (req.method === "DELETE" && one) {
      const at = account.webhooks.findIndex((w) => w.uuid === one[1]);
      if (at < 0) return send(res, 404, { title: "Resource Not Found", message: "The server could not find the requested resource." });
      account.webhooks.splice(at, 1);
      res.writeHead(204).end();
      return;
    }
    return send(res, 404, { title: "Resource Not Found", message: "The server could not find the requested resource." });
  });
  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    accounts,
    requests,
    failNext,
    addAccount({ paid = true } = {}) {
      const account: MockCalendlyAccount = {
        token: `eyJ${randomBytes(24).toString("base64url")}.${randomBytes(48).toString("base64url")}.${randomBytes(32).toString("base64url")}`,
        user: `${API}/users/${randomUUID()}`,
        organization: `${API}/organizations/${randomUUID()}`,
        paid,
        webhooks: [],
      };
      accounts.set(account.token, account);
      return account;
    },
    deliver(account, event, invitee, { t = Math.floor(Date.now() / 1000), key } = {}) {
      const w = account.webhooks[0];
      const payload = {
        event,
        created_at: new Date().toISOString(),
        created_by: account.user,
        payload: {
          uri: invitee.uri ?? inviteeUri(),
          email: invitee.email ?? "ana@example.test",
          first_name: null,
          last_name: null,
          name: invitee.name ?? "Ana Lopez",
          status: event === "invitee.canceled" ? "canceled" : "active",
          questions_and_answers: [],
          timezone: "America/Chicago",
          text_reminder_number: invitee.text_reminder_number ?? null,
          rescheduled: invitee.rescheduled ?? false,
          old_invitee: invitee.old_invitee ?? null,
          new_invitee: null,
          cancel_url: "https://calendly.com/cancellations/x",
          reschedule_url: "https://calendly.com/reschedulings/x",
          scheduled_event: {
            uri: `${API}/scheduled_events/${randomUUID()}`,
            name: invitee.event_name ?? "Kitchen estimate",
            status: event === "invitee.canceled" ? "canceled" : "active",
            start_time: invitee.start,
            end_time: invitee.end,
            event_type: `${API}/event_types/${randomUUID()}`,
            location: { type: "physical", location: "1 Main St" },
            invitees_counter: { total: 1, active: 1, limit: 1 },
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            event_memberships: [{ user: account.user }],
            event_guests: [],
          },
        },
      };
      const raw = JSON.stringify(payload);
      const signature = createHmac("sha256", key ?? w?.signing_key ?? "none").update(`${t}.${raw}`).digest("hex");
      return { raw, headers: { "content-type": "application/json", "calendly-webhook-signature": `t=${t},v1=${signature}` } };
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
