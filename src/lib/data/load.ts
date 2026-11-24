import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { type CardFilters, type CardSigner, copyTitles, type EmailState, type SigningRow } from "@/lib/signing/state";
import { wallClockToIso } from "@/lib/time";
import { notesNoun, type TranscriptView, transcriptView } from "@/lib/calls/words";
import { contactName } from "@/lib/contacts/phone";
import { positiveInt } from "@/lib/ids";
import { createServerSupabase } from "@/lib/supabase/server";
import { ROLES, type Role } from "@/lib/team/users";

// A route id ("12") as a number; anything else is a 404.
export const parseId = (raw: string): number => positiveInt(raw) ?? notFound();

// A search parameter (the first one when it repeats) as text; "" when it is missing.
export const param = (value: string | string[] | undefined): string => (Array.isArray(value) ? value[0] : value) ?? "";

type Result<T> = { data: T; error: { code?: string } | null };

// A failed query becomes an error page. Only the error code is logged: the message can carry row values.
function ok<T>(result: Result<T>, what: string): T {
  if (result.error) {
    console.error(`could not ${what}`, { code: result.error.code });
    throw new Error(`Could not ${what}.`);
  }
  return result.data;
}

export const rows = <T>(result: Result<T[] | null>, what: string): T[] => ok(result, what) ?? [];
export const row = <R>(result: Result<R>, what: string): R => ok(result, what);

const PAGE = 1000; // the API's max_rows: a page can be no longer

type Page<T> = { data: T[] | null; error: { code?: string } | null };

// Every row of an ordered query, in pages of PAGE, or the first `limit` of them. The order must be total (end it with the id), or pages overlap.
export async function allRows<T>(page: (from: number, to: number) => PromiseLike<Page<T>>, what: string, limit = Infinity): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; from < limit; from += PAGE) {
    const to = Math.min(from + PAGE, limit) - 1;
    const got = rows(await page(from, to), what);
    all.push(...got);
    if (got.length < to - from + 1) break;
  }
  return all;
}

// A to-one embed ("clients(name)") arrives as an object; the generated types also allow a list.
export const one = <T>(value: T | T[] | null | undefined): T | null => (Array.isArray(value) ? (value[0] ?? null) : (value ?? null));

// The session's verified claims (null without a valid session), checked once per render: the (app) layout and getUserId share it.
export const getClaims = cache(async () => (await (await createServerSupabase()).auth.getClaims()).data);

// The signed-in user's id, from the session's verified claims. The (app) layout requires a full MFA session too, but a page renders beside
// its layout, so a read that goes on with the service role after this never runs for a password-only session (Task SEC-1).
export const getUserId = cache(async () => {
  const claims = (await getClaims())?.claims;
  if (!claims?.sub) redirect("/login");
  if (claims.aal !== "aal2") redirect("/mfa");
  return claims.sub;
});

export type MemberRole = { agency_id: number; role: Role };
const isMemberRole = (row: { agency_id: number; role: string }): row is MemberRole => (ROLES as readonly string[]).includes(row.role);

// ---- The app shell (Task 99): the (app) layout's reads in one round trip (public.app_shell, security invoker: each part under the caller's
// own row-level security, as the six separate reads were).
type ClientRow = { id: number; agency_id: number; name: string; timezone: string; pack_key: string | null; pack_version: number | null; tag_options: string[] };
type ListedClient = ClientRow & { status: string; agencies: { is_demo: boolean } | null };
export type ShellEntitlements = { client_id: number; all_modules: boolean; modules: string[]; usage: unknown };
export type Shell = {
  clients: ListedClient[]; // by name; agencies is the demo flag (null when the agency cannot be read)
  packs: { key: string; name: string }[]; // newest version first
  roles: MemberRole[];
  entitlements: ShellEntitlements[]; // one per listed client the plan read answered
  approvals: number[]; // the client of each approval waiting for the caller
  open_tasks: number;
};

// One slot per render. getShell fills it; the helpers below take their answer from it only when this render's (app) layout asked for the
// shell. A page rendered on its own (a client-side navigation renders the new page, not the layouts above it) makes only its own small reads.
const shellSlot = cache((): { shell?: Promise<Shell | null> } => ({}));

/** The (app) layout's reads, one rpc per render; null when it failed (only the error code is logged: the message can carry row values). */
export function getShell(): Promise<Shell | null> {
  const slot = shellSlot();
  slot.shell ??= (async () => {
    const { data, error } = await (await createServerSupabase()).rpc("app_shell");
    if (error) {
      console.error("could not load the app shell", { code: error.code });
      return null;
    }
    const shell = data as unknown as Shell; // the function's own jsonb (supabase/tests/app_shell.test.sql pins its shape)
    return { ...shell, roles: shell.roles.filter(isMemberRole) }; // a role this code does not know grants nothing
  })();
  return slot.shell;
}

// What this render's shell holds (pick), else the helper's own read: without the shell, with a failed shell, or when it does not hold the
// answer (a client it does not list is read again, so only that read decides a 404).
export async function fromShell<T>(pick: (shell: Shell) => T | undefined, own: () => Promise<T>): Promise<T> {
  const shell = await shellSlot().shell;
  const found = shell ? pick(shell) : undefined;
  return found === undefined ? own() : found;
}

// Shared by the client layout and its pages: one query per request, none when the shell lists the client. A client the user cannot see is
// a 404.
export const getClient = cache(
  (clientId: number): Promise<ClientRow> =>
    fromShell(
      (shell) => {
        const listed = shell.clients.find((c) => c.id === clientId);
        if (!listed) return undefined;
        const { id, agency_id, name, timezone, pack_key, pack_version, tag_options } = listed;
        return { id, agency_id, name, timezone, pack_key, pack_version, tag_options };
      },
      async () => {
        const supabase = await createServerSupabase();
        const client = row(
          await supabase.from("clients").select("id, agency_id, name, timezone, pack_key, pack_version, tag_options").eq("id", clientId).maybeSingle(),
          "load the client",
        );
        return client ?? notFound();
      },
    ),
);

// The signed-in user's role in each agency they belong to, through the RLS client. One query per request (none with the shell). A role
// this code does not know is left out, so it grants nothing.
export const getMemberRoles = cache(
  (): Promise<MemberRole[]> =>
    fromShell(
      (shell) => shell.roles,
      async () => {
        const supabase = await createServerSupabase();
        const userId = await getUserId();
        return rows(await supabase.from("agency_members").select("agency_id, role").eq("user_id", userId), "load your team roles").filter(isMemberRole);
      },
    ),
);

// Billing is for owners and admins: of the given agency, or of any agency when none is given. The database enforces the same rule; this
// only decides what to show.
export const canManageBilling = (roles: MemberRole[], agencyId?: number): boolean =>
  roles.some((member) => (member.role === "owner" || member.role === "admin") && (agencyId === undefined || member.agency_id === agencyId));

// The signed-in user's role in the given agency (per-client UI passes the client's agency_id), or without one the strongest role across
// their memberships; null when there is none. Decides what to show only: the database enforces the roles.
export const getAgencyRole = cache(async (agencyId?: number): Promise<Role | null> => {
  const roles = (await getMemberRoles()).filter((member) => agencyId === undefined || member.agency_id === agencyId);
  return ROLES.find((role) => roles.some((member) => member.role === role)) ?? null;
});

// The signed-in user's powers on one client (Funding Task 1): admin (an owner or admin of its agency), money and vault (an owner or admin,
// or staff with that grant on the client). All false without MFA or access. One call per client and request. Decides what to show only:
// the database enforces the same rules.
export const getClientPowers = cache(async (clientId: number): Promise<{ admin: boolean; money: boolean; vault: boolean }> => {
  const supabase = await createServerSupabase();
  const [powers] = rows(await supabase.rpc("client_powers", { p_client_id: clientId }), "load your access to the client");
  return { admin: !!powers?.admin, money: !!powers?.money, vault: !!powers?.vault };
});

// Whether the client is Trifecta's own account (Task R6c-2 fix round 1, EN456 I1): the database's own test (private.is_trifecta_account,
// through public.is_trifecta_account, read with the member's own session). Only an ai-agency account can be; any other answers false without
// asking. Decides what to show and serve (Settings → Sending); the database refuses every other account itself (OB001).
export const getOwnAccount = cache(async (clientId: number, packKey: string | null): Promise<boolean> => {
  if (packKey !== "ai-agency") return false;
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc("is_trifecta_account", { p_client_id: clientId });
  if (error) throw new Error(`could not check the account (${error.code})`);
  return data === true;
});

// Task R6a-7: which of the member's accounts is Trifecta's own (public.trifecta_client_ids, one read for the menu's Prospecting). Throws
// when the read fails; the app layout then marks none.
export const getTrifectaClientIds = cache(async (): Promise<Set<number>> => {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc("trifecta_client_ids");
  if (error) throw Object.assign(new Error(`could not check the accounts (${error.code})`), { code: error.code });
  return new Set(data ?? []);
});

// Task DS-9 (C541): whether the client is a demo prospect's, for any member who reaches it (client_is_demo; demo_prospects is owner-read), once
// a request: the client layout and its pages hide every call and send on it. Throws when the read fails; the layout then shows its button.
export const getDemoClient = cache(async (clientId: number): Promise<boolean> => {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc("client_is_demo", { p_client_id: clientId });
  if (error) throw Object.assign(new Error(`could not read the demo line (${error.code})`), { code: error.code });
  return data === true;
});

// AIO-1 B3: whether an owner or admin turned all AI off for the client (a client_ai_off row; every member who reaches the client reads it)
export const getAiOff = cache(async (clientId: number): Promise<boolean> => {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.from("client_ai_off").select("client_id").eq("client_id", clientId).maybeSingle();
  if (error) throw Object.assign(new Error(`could not read the AI switch (${error.code})`), { code: error.code });
  return data !== null;
});

// Ruling EN283: whether the client's agency is the demo workspace (agencies.is_demo), whose sends are recorded "Demo: not sent" and never
// sent. The client list's own agencies(is_demo) embed, as the shell reads it (toSidebarClients), else this client's row alone, once a
// request. Throws when the read fails.
export const getDemoAgency = cache(
  (clientId: number): Promise<boolean> =>
    fromShell(
      (shell) => {
        const listed = shell.clients.find((c) => c.id === clientId);
        return listed ? listed.agencies?.is_demo === true : undefined;
      },
      async () => {
        const supabase = await createServerSupabase();
        const client = row(await supabase.from("clients").select("agencies!clients_agency_id_fkey(is_demo)").eq("id", clientId).maybeSingle(), "load the agency");
        return one(client?.agencies)?.is_demo === true;
      },
    ),
);

// Task DS-4 (demo-sprint-spec.md §8): the clients of the demo prospects the member reads (owners only: the rows' row-level security), for the
// switcher to leave out. Throws when the read fails; the app layout then marks none.
export const getDemoProspectClientIds = cache(async (): Promise<Set<number>> => {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.from("demo_prospects").select("client_id");
  if (error) throw Object.assign(new Error(`could not read the demo line (${error.code})`), { code: error.code });
  return new Set((data ?? []).map((row) => row.client_id));
});

// AIO-1 fix round 1: whether the signed-in member owns our own agency, so the shell shows the Demo line (demo_line_open, as its page asks).
export const getDemoLineOpen = cache(async (): Promise<boolean> => {
  const { data, error } = await (await createServerSupabase()).rpc("demo_line_open");
  if (error) throw Object.assign(new Error(`could not read the demo line (${error.code})`), { code: error.code });
  return data === true;
});

// The clients the user can see, by name. One query per request (none with the shell), shared by the app shell's sidebar and the client
// list. The raw result is returned so that each caller decides what a failure means: the list shows the error page.
// `agencies(is_demo)` rides along (a to-one embed, filtered by the agencies select policy; named by its foreign key, as agencies.alert_client_id
// is a second link between the two tables, engine Task 21) so the shell can label a demo workspace
// without a query of its own; see toSidebarClients and showDemoBadge in src/lib/shell.ts.
export const getClients = cache(
  (): Promise<Result<ListedClient[] | null>> =>
    fromShell<Result<ListedClient[] | null>>(
      (shell) => ({ data: shell.clients, error: null }),
      async () => {
        const supabase = await createServerSupabase();
        return supabase.from("clients").select("id, agency_id, name, timezone, pack_key, pack_version, status, tag_options, agencies!clients_agency_id_fkey(is_demo)").order("name");
      },
    ),
);

// The Deleted list of All clients (ruling EN100): the clients in Deleted of the agencies the user owns, newest first; none for anyone else.
export const getDeletedClients = cache(async () => {
  const supabase = await createServerSupabase();
  return supabase.rpc("deleted_clients");
});

// Pack names for the sidebar, newest version first (so the first name seen for a key is the current one).
export const getPackNames = cache(
  (): Promise<Result<{ key: string; name: string }[] | null>> =>
    fromShell<Result<{ key: string; name: string }[] | null>>(
      (shell) => ({ data: shell.packs, error: null }),
      async () => {
        const supabase = await createServerSupabase();
        return supabase.from("packs").select("key, name").order("version", { ascending: false });
      },
    ),
);

export type MessageWords = { subject: string | null; body: string | null };

// C600 (rulings EN994, EN998): members read a message's subject and body only through message_texts, which shows "[amount]" for each figure
// to a member without the money grant on our own agency's funding client. The rows come back with their words (null for one no longer
// there); one call per PAGE ids.
export async function withTexts<T extends { id: number }>(
  supabase: Awaited<ReturnType<typeof createServerSupabase>>,
  clientId: number,
  found: T[],
  reader: "message_texts" | "scheduled_message_texts" = "message_texts", // AIO-1 C610: a Send later message's words, masked the same way
): Promise<(T & MessageWords)[]> {
  const words = new Map<number, MessageWords>();
  for (let from = 0; from < found.length; from += PAGE) {
    const ids = found.slice(from, from + PAGE).map((m) => m.id);
    for (const t of rows(await supabase.rpc(reader, { p_client_id: clientId, p_ids: ids }), "load the messages' words"))
      words.set(t.id, { subject: t.subject ?? null, body: t.body ?? null });
  }
  return found.map((m) => ({ ...m, ...(words.get(m.id) ?? { subject: null, body: null }) }));
}

// The engine's messages the timeline's text and email activities point at ({"message_id": n}, engine Task 21, EF20), read with the
// member's own row-level security: by id, for the timeline to show the subject or the first words (withTexts) and the status. A message
// retention removed is simply not in the map (the timeline says so).
export type TimelineMessage = { channel: string; subject: string | null; body: string | null; status: string };
export async function timelineMessages(
  supabase: Awaited<ReturnType<typeof createServerSupabase>>,
  clientId: number,
  activities: { type: string; body: unknown }[],
): Promise<Map<number, TimelineMessage>> {
  const ids = activities.flatMap(({ type, body }) => {
    const id = (type === "sms" || type === "email") && typeof body === "object" && body !== null ? (body as { message_id?: unknown }).message_id : undefined;
    return typeof id === "number" ? [id] : [];
  });
  if (ids.length === 0) return new Map();
  const found = rows(await supabase.from("messages").select("id, channel, status").eq("client_id", clientId).in("id", ids), "load the timeline's messages");
  return new Map((await withTexts(supabase, clientId, found)).map(({ id, ...message }) => [id, message]));
}

// F2-J (ruling EN941, 7): the documents lists' names for a signing's copies (copyTitles), by document id, read with the member's own session
export async function signedCopyTitles(supabase: Awaited<ReturnType<typeof createServerSupabase>>, clientId: number, documentIds: number[]): Promise<Map<number, string>> {
  if (documentIds.length === 0) return new Map();
  const ids = documentIds.join(",");
  const found = rows(
    await supabase
      .from("signing_requests")
      .select("title, original_document_id, signed_document_id, signing_signers(name, signed_name)")
      .eq("client_id", clientId)
      .or(`original_document_id.in.(${ids}),signed_document_id.in.(${ids})`),
    "load the signed copies' names",
  );
  return copyTitles(found);
}

// The signing requests the timeline's signing lines point at ({"signing_id": n, "event": ...}; engine Task 84b): their titles, by id, read
// with the member's own session. One the member cannot read is not in the map (the line then says only what happened).
export async function timelineSignings(
  supabase: Awaited<ReturnType<typeof createServerSupabase>>,
  clientId: number,
  activities: { type: string; body: unknown }[],
): Promise<Map<number, string>> {
  const ids = activities.flatMap(({ type, body }) => {
    const id = type === "system" && typeof body === "object" && body !== null ? (body as { signing_id?: unknown }).signing_id : undefined;
    return typeof id === "number" ? [id] : [];
  });
  if (ids.length === 0) return new Map();
  const found = rows(await supabase.from("signing_requests").select("id, title").eq("client_id", clientId).in("id", ids), "load the timeline's documents");
  return new Map(found.map(({ id, title }) => [id, title]));
}

// Signing requests for a list (engine Task 84b), newest first, read with the member's own session: the client's (the Documents tab, by
// status), a contact's or a deal's. Each carries its signer's email outcome since its latest link, read in SQL (signing_email_states, fix
// round 1 I2: never every event through PostgREST's row cap), so its status reads in words (signingState), and how many of its signers
// signed ("Signed 1 of 2", Task 85a).
export async function signingRows(
  supabase: Awaited<ReturnType<typeof createServerSupabase>>,
  clientId: number,
  match: { contact_id?: number; opportunity_id?: number },
  statuses: string[] | null = null,
  limit = 100,
): Promise<SigningRow[]> {
  let query = supabase
    .from("signing_requests")
    .select("id, title, status, sent_at, signed_at, contact_id, contacts(first_name, last_name, email, phone), signing_signers(status)")
    .match({ client_id: clientId, ...match })
    .order("sent_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);
  if (statuses) query = query.in("status", statuses);
  const requests = rows(await query, "load the documents");
  const states = await signingEmailStates(supabase, clientId, requests.map((r) => r.id));
  return requests.map((r) => ({
    id: r.id,
    title: r.title,
    status: r.status,
    sent_at: r.sent_at,
    signed_at: r.signed_at,
    contact_id: r.contact_id,
    contact: r.contacts ? contactName(r.contacts) : "",
    email: states.get(r.id) ?? null,
    signers: { signed: r.signing_signers.filter((x) => x.status === "signed").length, total: r.signing_signers.length },
  }));
}

/** Task ES-2b (item 4): one request as a Documents card shows it. */
export type SigningCard = {
  id: number;
  title: string;
  status: string;
  purpose: string | null;
  sent_at: string;
  signed_at: string | null;
  contact_id: number | null;
  contact: string;
  template: string | null;
  signers: CardSigner[];
  email: EmailState | null;
  last: { kind: string; at: string } | null;
};

// a signer's name or address holding these words (any case; % and _ are taken as they are), the requests' ids, at most 500
async function signerMatches(supabase: Awaited<ReturnType<typeof createServerSupabase>>, clientId: number, words: string): Promise<number[]> {
  const pattern = `%${words.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const [byName, byEmail] = await Promise.all(
    (["name", "email"] as const).map((column) => supabase.from("signing_signers").select("request_id").eq("client_id", clientId).ilike(column, pattern).limit(500)),
  );
  return [...new Set([...rows(byName!, "find the signers"), ...rows(byEmail!, "find the signers")].map((s) => s.request_id))];
}

/**
 * Task ES-2b (item 4): the client's requests as Documents cards, newest first, by the filters (status, a signer's name or email, the day
 * sent from and to in the client's time zone, the template or none), each with its signers, template, email state and latest event.
 */
export async function signingCards(supabase: Awaited<ReturnType<typeof createServerSupabase>>, clientId: number, timeZone: string, filters: CardFilters, limit = 100): Promise<SigningCard[]> {
  let query = supabase
    .from("signing_requests")
    .select(
      "id, title, status, purpose, sent_at, signed_at, contact_id, contacts(first_name, last_name, email, phone), signing_templates(name), signing_signers(position, signing_group, role, name, email, status, expires_at)",
    )
    .eq("client_id", clientId)
    .order("sent_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);
  if (filters.statuses) query = query.in("status", filters.statuses);
  if (filters.template === "none") query = query.is("template_id", null);
  else if (filters.template !== "") query = query.eq("template_id", filters.template);
  const from = filters.from ? wallClockToIso(`${filters.from}T00:00`, timeZone) : null;
  const to = filters.to ? wallClockToIso(`${filters.to}T23:59`, timeZone) : null;
  if (from) query = query.gte("sent_at", from);
  if (to) query = query.lt("sent_at", new Date(Date.parse(to) + 60_000).toISOString());
  if (filters.signer) {
    const ids = await signerMatches(supabase, clientId, filters.signer);
    if (ids.length === 0) return [];
    query = query.in("id", ids);
  }
  const requests = rows(await query, "load the documents");
  const ids = requests.map((r) => r.id);
  const [states, last] = await Promise.all([
    signingEmailStates(supabase, clientId, ids),
    ids.length === 0 ? [] : rows(await supabase.rpc("signing_last_activity", { p_client_id: clientId, p_request_ids: ids }), "load the documents' latest events"),
  ]);
  const lastOf = new Map(last.map((e) => [e.request_id, { kind: e.kind, at: e.at }]));
  return requests.map((r) => ({
    id: r.id,
    title: r.title,
    status: r.status,
    purpose: r.purpose,
    sent_at: r.sent_at,
    signed_at: r.signed_at,
    contact_id: r.contact_id,
    contact: r.contacts ? contactName(r.contacts) : "",
    template: r.signing_templates?.name ?? null,
    signers: [...r.signing_signers].sort((a, b) => a.position - b.position),
    email: states.get(r.id) ?? null,
    last: lastOf.get(r.id) ?? null,
  }));
}

/** Each request's email outcome since its latest link (signing_email_states, at most 500 requests a call), by request id. */
export async function signingEmailStates(supabase: Awaited<ReturnType<typeof createServerSupabase>>, clientId: number, requestIds: number[]): Promise<Map<number, EmailState>> {
  if (requestIds.length === 0) return new Map();
  const found = rows(await supabase.rpc("signing_email_states", { p_client_id: clientId, p_request_ids: requestIds }), "load the documents' emails");
  return new Map(found.map(({ request_id, ...state }) => [request_id, state]));
}

/** How many reminders went to the signer (its `reminded` events, written only when the provider took the email; fix round 1, I1). */
export async function signingReminderCount(supabase: Awaited<ReturnType<typeof createServerSupabase>>, clientId: number, signerId: number): Promise<number> {
  const result = await supabase.from("signing_events").select("id", { count: "exact", head: true }).match({ client_id: clientId, signer_id: signerId, kind: "reminded" });
  ok(result, "count the reminders");
  return result.count ?? 0;
}

// The saved contracts the send form offers (engine Task 84b): every stored contract of the client for a member with the vault power, else
// only the member's own upload of the last 24 hours that no request uses yet (signing_create's rule, review C2; the database checks it
// again). Newest first.
export async function signingContracts(
  supabase: Awaited<ReturnType<typeof createServerSupabase>>,
  clientId: number,
  vault: boolean,
  userId: string,
): Promise<{ id: number; file_name: string }[]> {
  // only PDFs (Task 84b re-review B2): a contract may also be a drawn signature (image/png, Task 85a) or another file. Task 88 fix round 1
  // (I3): a file rendered from a written template (any version) is that template's, never a saved contract; left out in the query (an
  // anti-join on signing_written_files), before the limit, so written versions never crowd out older uploads (Task 92-11, C73)
  let query = supabase
    .from("vault_documents")
    .select("id, file_name, signing_written_files!left(document_id)")
    .match({ client_id: clientId, class: "contract", status: "stored", source: "staff", mime: "application/pdf" })
    .is("signing_written_files", null);
  if (!vault) query = query.eq("uploaded_by", userId).gt("created_at", new Date(Date.now() - 86_400_000).toISOString());
  const found = rows(await query.order("id", { ascending: false }).limit(50), "load the saved contracts").map(({ id, file_name }) => ({ id, file_name }));
  if (vault || found.length === 0) return found;
  // fix round 1 (M7): without the vault power, only an upload no request uses yet can be sent
  const used = rows(await supabase.from("signing_requests").select("original_document_id").eq("client_id", clientId).in("original_document_id", found.map((d) => d.id)), "load the sent contracts");
  return found.filter((d) => !used.some((u) => u.original_document_id === d.id));
}

// The client's signing templates not archived (Task 85b), by name: the send form's "Template" and the workflow step's choice. ES-2a fix
// round 1 (item 17): with each one's signers (position and role), so the send form offers each its own identity check.
export async function signingTemplates(
  supabase: Awaited<ReturnType<typeof createServerSupabase>>,
  clientId: number,
): Promise<{ id: number; name: string; signers: { position: number; role: string }[] }[]> {
  const found = rows(await supabase.from("signing_templates").select("id, name, roles").eq("client_id", clientId).is("archived_at", null).order("name").order("id"), "load the signing templates");
  return found.map(({ roles, ...t }) => {
    const list = Array.isArray(roles) ? (roles as { position?: unknown; role?: unknown }[]) : [];
    const signers = list.flatMap((r) => (typeof r?.position === "number" ? [{ position: r.position, role: typeof r.role === "string" && r.role.trim() ? r.role : `Signer ${r.position}` }] : []));
    return { ...t, signers: signers.length > 0 ? signers : [{ position: 1, role: "Signer 1" }] };
  });
}

// The calls the timeline's call lines point at ({"call_id": n}; engine Task 83), read with the member's own session. A call with a
// voicemail gets the address that plays it (the voicemail route, never Twilio's); a recorded call (Task 93) the same route's ?part=recording.
export type TimelineCall = {
  direction: string; // Task R4b-1: a call out (ring-my-phone) reads as one
  provider?: string; // Task DS-3: a typed demo chat's call (provider demo, in) reads as "Typed demo"
  status: string | null;
  answered: boolean | null;
  duration_seconds: number | null;
  voicemail_seconds: number | null;
  voicemail: string | null;
  recording_seconds: number | null;
  recording: string | null;
  notes?: { view: TranscriptView; noun: "call" | "voicemail" } | null; // Task R4b-3: its transcript and AI summary, when there is one
};
export async function timelineCalls(
  supabase: Awaited<ReturnType<typeof createServerSupabase>>,
  clientId: number,
  activities: { type: string; body: unknown }[],
): Promise<Map<number, TimelineCall>> {
  const ids = activities.flatMap(({ type, body }) => {
    const id = type === "call" && typeof body === "object" && body !== null ? (body as { call_id?: unknown }).call_id : undefined;
    return typeof id === "number" ? [id] : [];
  });
  if (ids.length === 0) return new Map();
  const found = rows(
    await supabase
      .from("calls")
      .select("id, direction, provider, status, answered, duration_seconds, voicemail_seconds, voicemail_ref, recording_seconds, recording_ref, call_transcripts(origin, status, body, summary, summary_skip, failure, created_at, updated_at, intent, urgency, follow_up)")
      .eq("client_id", clientId)
      .in("id", ids),
    "load the timeline's calls",
  );
  const now = new Date();
  return new Map(
    found.map(({ id, voicemail_ref, recording_ref, call_transcripts, ...call }) => {
      const play = `/clients/${clientId}/calls/${id}/voicemail`;
      const transcript = call_transcripts[0];
      const noun = notesNoun(recording_ref !== null, transcript?.origin);
      const notes = transcript ? { view: transcriptView(transcript, now, noun), noun } : null;
      return [id, { ...call, voicemail: voicemail_ref ? play : null, recording: recording_ref ? `${play}?part=recording` : null, notes }];
    }),
  );
}
