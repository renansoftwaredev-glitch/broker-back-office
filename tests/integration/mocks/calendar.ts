// A stand-in for Google Calendar's events API (engine Task 22), on the Google mock's own server: the app reads GOOGLE_BASE_URL at call time
// and puts Google's own paths after it, so one server answers the sign-in page, the token endpoint and Calendar. Paths, parameters and
// bodies are Google's, as https://developers.google.com/workspace/calendar/api/guides/sync and .../v3/reference/events/{list,insert,get}
// document them (task-22-verify.md):
//   GET  /calendar/v3/calendars/primary/events        a full sync pages through every event (deleted ones too, as showDeleted=true asks)
//                                                     and ends with nextSyncToken; with syncToken only what changed since; an expired token
//                                                     is 410 fullSyncRequired; a syncToken with timeMin, q, privateExtendedProperty and the
//                                                     other forbidden parameters is 400 (rows 4-6)
//   POST /calendar/v3/calendars/primary/events        insert, with the client's own id; an id already used is 409 (row 29)
//   GET  /calendar/v3/calendars/primary/events/{id}   one event, else 404
//   GET  /calendar/v3/calendars/primary/events?timeMin=…&timeMax=…   (Task R5b-1) the events that overlap the window, with the
//                                                     calendar's timeZone, paged like a full sync
//   POST /calendar/v3/freeBusy                        (Task R5b-1, .../v3/reference/freebusy/query, read 2026-10-24) each asked calendar's
//                                                     busy ranges inside [timeMin, timeMax), or errors [notFound] for one it cannot see
//   PATCH  /calendar/v3/calendars/primary/events/{id} (Task R5b-4, .../v3/reference/events/patch, read 2026-10-25) the fields sent replace
//                                                     the event's (an array too); 404 notFound for an id it does not hold
//   DELETE /calendar/v3/calendars/primary/events/{id} (Task R5b-4, .../events/delete and guides/errors) 204 and the event is cancelled (its
//                                                     details kept, as on the organizer's calendar); 410 deleted when it was already;
//                                                     404 notFound for an id it does not hold
// A deleted event keeps only its id and status "cancelled" (row 3b). An access token the token endpoint never gave is 401. Anything else is
// the Google mock's 404. Port 0, GOOGLE_BASE_URL set until closed.
// Task R5c-3: "primary" is the calendar of the account the token was given for: an account in `personal` has its own events; every other
// account reads and writes `events`. Meet (.../guides/create-events, "Video conferences", read 2026-10-30): with conferenceDataVersion=1 an
// insert's conferenceData.createRequest makes a Meet link (the same one for the same requestId), hangoutLink and the video entry point;
// conferenceData copied from another event is kept as it is; without conferenceDataVersion=1 conferenceData is ignored. `meetPending`
// answers the next creates "pending" (no link yet); a later read or patch finds the link made.
import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { type GoogleMock, startGoogleMock } from "./google";

type Event = Record<string, unknown> & { id: string };
const FORBIDDEN_WITH_SYNC = ["iCalUID", "orderBy", "privateExtendedProperty", "q", "sharedExtendedProperty", "timeMin", "timeMax", "updatedMin"];
const PATH = "/calendar/v3/calendars/primary/events";
const FREE_BUSY = "/calendar/v3/freeBusy";

export type CalendarMock = GoogleMock & {
  /** The calendar's events by id, as Google holds them now. */
  events: Map<string, Event>;
  /** Every list request's query, in order. */
  lists: Record<string, string>[];
  /** Every insert's query and body, accepted or not (Task R5c-3: and the account, when it went to a person's own calendar). */
  inserts: { query: Record<string, string>; body: Record<string, unknown>; account?: string }[];
  /** Task R5b-4: every patch's event id, query and body, accepted or not. */
  patches: { id: string; query: Record<string, string>; body: Record<string, unknown>; account?: string }[];
  /** Task R5b-4: every delete's event id and query, accepted or not. */
  deletes: { id: string; query: Record<string, string>; account?: string }[];
  /** Task R5c-3: the own calendars of these accounts (a person's own Google), by their address. */
  personal: Map<string, Map<string, Event>>;
  /** Task R5c-3: how many of the next Meet creates answer "pending". */
  meetPending: number;
  /** Task R5c-3 fix round (EN497 M3): milliseconds each insert waits before it answers (stored at once). */
  insertDelayMs: number;
  /** Events per page (Google's maxResults; default 250). */
  pageSize: number;
  /** Milliseconds each list answer waits. */
  listDelayMs: number;
  /** The next insert is stored, then the connection drops before Google answers (a lost outcome). */
  loseNextInsert: boolean;
  /** The next answers to a list, an insert, a patch or a delete, instead of the real one (status and Google's error body), in order. */
  failNext: { status: number; body: unknown; headers?: Record<string, string> }[]; // headers: Task R5b-4 fix round 1 (M4), Retry-After
  /** An event someone adds or changes in Google Calendar (a new booking, a move). */
  put(event: Event): void;
  /** Task R5b-1: the busy ranges Google holds per calendar id (an address); an id not here is a calendar it cannot see (notFound). */
  busy: Map<string, { start: string; end: string }[]>;
  /** Every freeBusy request's body, in order. */
  freeBusyQueries: Record<string, unknown>[];
  /** The next answers to a freeBusy request, instead of the real one, in order. */
  freeBusyFail: { status: number; body: unknown }[];
  /** The calendar's own time zone (events.list's timeZone). */
  timeZone: string;
  /** Someone deletes an event in Google Calendar: only its id and status remain. */
  remove(id: string): void;
  /** Every sync token stops working (Google's "token expiration or changes in related ACLs"). */
  expireSyncTokens(): void;
};

const error = (code: number, reason: string, message: string) => ({ error: { code, message, errors: [{ domain: "global", reason, message }] } });

// Task R5c-3: a Meet code from the create request's id ("abc-defg-hij"), the same for the same id
function meetCode(requestId: string): string {
  const letters = [...createHash("sha256").update(requestId).digest()].slice(0, 10).map((b) => String.fromCharCode(97 + (b % 26))).join("");
  return `${letters.slice(0, 3)}-${letters.slice(3, 7)}-${letters.slice(7, 10)}`;
}
const meetData = (requestId: string, code: string) => ({
  createRequest: { requestId, conferenceSolutionKey: { type: "hangoutsMeet" }, status: { statusCode: "success" } },
  entryPoints: [{ entryPointType: "video", uri: `https://meet.google.com/${code}`, label: `meet.google.com/${code}` }],
  conferenceSolution: { key: { type: "hangoutsMeet" }, name: "Google Meet" },
  conferenceId: code,
});
// a pending conference is made by the time the event is read again
function settle(event: Event): Event {
  const data = event.conferenceData as { createRequest?: { requestId?: string; status?: { statusCode?: string } } } | undefined;
  if (data?.createRequest?.status?.statusCode !== "pending") return event;
  const requestId = data.createRequest.requestId ?? event.id;
  return { ...event, conferenceData: meetData(requestId, meetCode(requestId)), hangoutLink: `https://meet.google.com/${meetCode(requestId)}` };
}

export async function startCalendarMock(options: { clientId: string; clientSecret: string; port?: number }): Promise<CalendarMock> {
  const holder: { mock?: CalendarMock } = {};
  let version = 0; // every change gets the next number; a sync token remembers the number it was given at
  const changedAt = new Map<string, number>();
  const tokens = new Map<string, number>();
  const pages = new Map<string, { ids: string[]; offset: number; sync: number }>();
  let serial = 0;

  const route = async (request: IncomingMessage, response: ServerResponse, path: string): Promise<boolean> => {
    if (!path.startsWith(PATH) && path !== FREE_BUSY) return false;
    const mock = holder.mock!;
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { "content-type": "application/json; charset=UTF-8", ...headers });
      response.end(JSON.stringify(body));
    };
    const answer = (status: number, body: unknown, headers?: Record<string, string>) => {
      json(status, body, headers);
      return true;
    };
    const token = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "")?.[1] ?? "";
    if (!mock.accessTokens.includes(token)) {
      json(401, error(401, "authError", "Request had invalid authentication credentials."));
      return true;
    }
    const url = new URL(request.url ?? "/", "http://mock.invalid");
    const query = Object.fromEntries(url.searchParams);
    // Task R5c-3: whose primary calendar this is
    const account = mock.accountOf(token);
    const store = (account && mock.personal.get(account)) || mock.events;
    const keep = (event: Event) => {
      if (store === mock.events) return mock.put(event);
      store.set(event.id, event);
      changedAt.set(event.id, ++version);
    };
    // Task R5c-3: conferenceData as Google treats it (see the top of this file)
    const conference = (body: Record<string, unknown>, before: Event | undefined): Record<string, unknown> => {
      if (query.conferenceDataVersion !== "1" || body.conferenceData === undefined) {
        const rest = { ...body };
        delete rest.conferenceData;
        return rest;
      }
      const data = body.conferenceData as { createRequest?: { requestId?: string }; entryPoints?: { entryPointType?: string; uri?: string }[] };
      if (data.createRequest) {
        const requestId = data.createRequest.requestId ?? "";
        if (mock.meetPending > 0) {
          mock.meetPending--;
          return { ...body, conferenceData: { createRequest: { ...data.createRequest, status: { statusCode: "pending" } } } };
        }
        const made = (before?.conferenceData as { conferenceId?: string } | undefined)?.conferenceId ?? meetCode(requestId);
        return { ...body, conferenceData: meetData(requestId, made), hangoutLink: `https://meet.google.com/${made}` };
      }
      const video = data.entryPoints?.find((e) => e.entryPointType === "video")?.uri;
      return { ...body, ...(video && { hangoutLink: video }) };
    };

    if (request.method === "POST" && path === FREE_BUSY) {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { timeMin?: string; timeMax?: string; items?: { id?: string }[] };
      mock.freeBusyQueries.push(body);
      const fail = mock.freeBusyFail.shift();
      if (fail) return answer(fail.status, fail.body);
      const from = Date.parse(body.timeMin ?? "");
      const to = Date.parse(body.timeMax ?? "");
      if (!(from < to)) return answer(400, error(400, "timeRangeEmpty", "The specified time range is empty."));
      const calendars: Record<string, unknown> = {};
      for (const { id = "" } of body.items ?? []) {
        const held = mock.busy.get(id);
        calendars[id] = held
          ? {
              busy: held
                .filter((b) => Date.parse(b.start) < to && Date.parse(b.end) > from)
                .map((b) => ({ start: new Date(Math.max(Date.parse(b.start), from)).toISOString(), end: new Date(Math.min(Date.parse(b.end), to)).toISOString() })),
            }
          : { errors: [{ domain: "global", reason: "notFound" }], busy: [] };
      }
      return answer(200, { kind: "calendar#freeBusy", timeMin: body.timeMin, timeMax: body.timeMax, calendars });
    }

    if (request.method === "GET" && path === PATH) {
      mock.lists.push(query);
      if (mock.listDelayMs) await new Promise((resolve) => setTimeout(resolve, mock.listDelayMs));
      const fail = mock.failNext.shift();
      if (fail) return answer(fail.status, fail.body, fail.headers);
      if (query.syncToken !== undefined && FORBIDDEN_WITH_SYNC.some((name) => name in query)) {
        return answer(400, error(400, "invalid", "Invalid sync token value."));
      }
      let page: { ids: string[]; offset: number; sync: number };
      if (query.pageToken !== undefined) {
        const known = pages.get(query.pageToken);
        if (!known) return answer(400, error(400, "invalid", "Invalid page token value."));
        page = known;
      } else {
        let since = -1;
        if (query.syncToken !== undefined) {
          const at = tokens.get(query.syncToken);
          if (at === undefined) return answer(410, error(410, "fullSyncRequired", "Sync token is no longer valid, a full sync is required."));
          since = at;
        }
        // a window (Task R5b-1): the events that overlap it, deleted ones left out (showDeleted is false by default)
        const from = Date.parse(query.timeMin ?? "");
        const to = Date.parse(query.timeMax ?? "");
        const inWindow = (event: Event) => {
          const start = event.start as { dateTime?: string; date?: string } | undefined;
          const end = event.end as { dateTime?: string; date?: string } | undefined;
          return event.status !== "cancelled" && Date.parse(start?.dateTime ?? start?.date ?? "") < to && Date.parse(end?.dateTime ?? end?.date ?? "") > from - 86_400_000;
        };
        const ids = [...store.keys()].filter((id) => (changedAt.get(id) ?? 0) > since && (query.timeMin === undefined || inWindow(store.get(id)!)));
        // orderBy=startTime: soonest first, and only with singleEvents=true (Google's rule)
        if (query.orderBy === "startTime") {
          if (query.singleEvents !== "true") return answer(400, error(400, "invalid", "The requested ordering is not available for the particular query."));
          const startOf = (id: string) => {
            const start = store.get(id)!.start as { dateTime?: string; date?: string } | undefined;
            return Date.parse(start?.dateTime ?? start?.date ?? "");
          };
          ids.sort((a, b) => startOf(a) - startOf(b));
        }
        page = { ids, offset: 0, sync: version };
      }
      const size = Math.min(Number(query.maxResults ?? 250) || 250, mock.pageSize);
      const items = page.ids.slice(page.offset, page.offset + size).map((id) => store.get(id)!);
      const body: Record<string, unknown> = { kind: "calendar#events", timeZone: mock.timeZone, items };
      if (page.offset + size < page.ids.length) {
        const next = `page-${++serial}`;
        pages.set(next, { ...page, offset: page.offset + size });
        body.nextPageToken = next;
      } else {
        const sync = `sync-${++serial}`;
        tokens.set(sync, page.sync);
        body.nextSyncToken = sync;
      }
      json(200, body);
      return true;
    }

    if (request.method === "POST" && path === PATH) {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      mock.inserts.push({ query, body, ...(store !== mock.events && { account }) });
      const fail = mock.failNext.shift();
      if (fail) return answer(fail.status, fail.body, fail.headers);
      const id = typeof body.id === "string" ? body.id : `ev${++serial}`;
      if (!/^[a-v0-9]{5,1024}$/.test(id)) return answer(400, error(400, "invalid", "Invalid resource id value."));
      if (store.has(id)) return answer(409, error(409, "duplicate", "The requested identifier already exists."));
      const event: Event = { kind: "calendar#event", status: "confirmed", ...conference(body, undefined), id };
      keep(event);
      if (mock.insertDelayMs) await new Promise((resolve) => setTimeout(resolve, mock.insertDelayMs));
      if (mock.loseNextInsert) {
        mock.loseNextInsert = false;
        request.socket.destroy(); // stored, but the answer never arrives
        return true;
      }
      json(200, event);
      return true;
    }

    const one = /^\/calendar\/v3\/calendars\/primary\/events\/([^/]+)$/.exec(path);
    if (request.method === "GET" && one) {
      const found = store.get(decodeURIComponent(one[1]!));
      if (!found) return answer(404, error(404, "notFound", "Not Found"));
      const event = settle(found);
      if (event !== found) keep(event);
      json(200, event);
      return true;
    }
    if (request.method === "PATCH" && one) {
      const id = decodeURIComponent(one[1]!);
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      mock.patches.push({ id, query, body, ...(store !== mock.events && { account }) });
      const fail = mock.failNext.shift();
      if (fail) return answer(fail.status, fail.body, fail.headers);
      const event = store.get(id);
      if (!event) return answer(404, error(404, "notFound", "Not Found"));
      const patched: Event = settle({ ...event, ...conference(body, event), id });
      keep(patched);
      return answer(200, patched);
    }
    if (request.method === "DELETE" && one) {
      const id = decodeURIComponent(one[1]!);
      mock.deletes.push({ id, query, ...(store !== mock.events && { account }) });
      const fail = mock.failNext.shift();
      if (fail) return answer(fail.status, fail.body, fail.headers);
      const event = store.get(id);
      if (!event) return answer(404, error(404, "notFound", "Not Found"));
      if (event.status === "cancelled") return answer(410, error(410, "deleted", "Resource has been deleted"));
      keep({ ...event, status: "cancelled" });
      response.writeHead(204);
      response.end();
      return true;
    }
    return false;
  };

  const google = await startGoogleMock({ ...options, route });
  holder.mock = Object.assign(google, {
    events: new Map<string, Event>(),
    lists: [] as Record<string, string>[],
    inserts: [] as { query: Record<string, string>; body: Record<string, unknown>; account?: string }[],
    patches: [] as { id: string; query: Record<string, string>; body: Record<string, unknown>; account?: string }[],
    deletes: [] as { id: string; query: Record<string, string>; account?: string }[],
    personal: new Map<string, Map<string, Event>>(),
    meetPending: 0,
    insertDelayMs: 0,
    pageSize: 250,
    listDelayMs: 0,
    loseNextInsert: false,
    failNext: [] as { status: number; body: unknown; headers?: Record<string, string> }[],
    busy: new Map<string, { start: string; end: string }[]>(),
    freeBusyQueries: [] as Record<string, unknown>[],
    freeBusyFail: [] as { status: number; body: unknown }[],
    timeZone: "America/Chicago",
    put(event: Event) {
      holder.mock!.events.set(event.id, event);
      changedAt.set(event.id, ++version);
    },
    remove(id: string) {
      holder.mock!.put({ id, status: "cancelled" });
    },
    expireSyncTokens() {
      tokens.clear();
    },
  });
  return holder.mock;
}
