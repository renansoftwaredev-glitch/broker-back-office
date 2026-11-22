import "server-only";
import { notFound } from "next/navigation";
import { contactName } from "@/lib/contacts/phone";
import { GOOGLE_SCOPES } from "@/lib/connectors/google/spec";
import { getClient, getClientPowers, one, row, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { formatDateTime, relativeTime } from "@/lib/format";
import { CAPABILITIES, isPaymentProvider } from "@/lib/payments/capabilities";
import { bookingLink } from "@/lib/booking/links";
import { getOwnAgencyClient } from "@/lib/clients/own-agency";
import { createServerSupabase } from "@/lib/supabase/server";
import { addDays, wallClockToIso } from "@/lib/time";
import { triggerSpec } from "./catalog";
import { aiOff, isStatusOnly, twilioOff } from "./content";
import { parseDefinition, type WorkflowDefinition, walkNodes } from "./definition";
import { bulkState, describeEvent, FORMER_MEMBER, finalText, reviewSubject, runStatus, startReason, stepLabel, stepName } from "./describe";
import { agencyOnly, agencyOnlyKeys, type GalleryTemplate, galleryFor, latestPacks, packTemplateKeys, recordNeeds, startsWords, whenWords } from "./gallery";
import type { FolderRecord } from "./folders";
import { GOALS, type Goal, templateGoal } from "./goals";
import { type NeedsStatus, placeholderGaps, type Sending, sendingReady, workflowHints, workflowNeeds } from "./needs";
import type { PlaceholderContext } from "./placeholders";
import type { DescribeNames } from "./registry";

// What the Workflows list and the builder read, through row-level security: a member sees the workflows of the clients they reach.
// Decides what to show only; the database enforces who may publish and switch.

type Supabase = Awaited<ReturnType<typeof createServerSupabase>>;
// field_list: an outbound endpoint's allow-list (EN57); a step sends only the values ticked on it as well
type Endpoint = { id: number; name: string; direction: string; field_list: string[] };

export type WorkflowRow = {
  id: number;
  name: string;
  enabled: boolean;
  version: number | null;
  starts: string; // what starts it, in one line: "When a new lead arrives" (Task 95b, whenWords)
  steps: number; // every step, inside branches and waits too
  kinds: string[]; // the trigger kinds, for the list's Trigger filter (Task 78) and the row's icon (the first)
  active: number;
  waiting: number;
  failed: number;
  lastRun: string | null;
  needs: string[];
  hints: string[]; // said under Ready; they stop nothing (workflowHints)
  // the draft differs from the live version (EN54)
  unpublished: boolean;
  folderId: number | null; // Task 97
  // in the trash: "Deleted Oct 9 · removed for good Jan 7" (Task 78)
  deleted: string | null;
};

const PURGE_DAYS = 90; // private.purge_deleted_workflows
const dayIn = (ms: number, timeZone: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone }).format(new Date(ms));
const deletedWords = (iso: string, timeZone: string) =>
  `Deleted ${dayIn(Date.parse(iso), timeZone)} · removed for good ${dayIn(Date.parse(iso) + PURGE_DAYS * 86_400_000, timeZone)}`;

const payLinks = (provider: string, live: ReadonlySet<string>) => isPaymentProvider(provider) && CAPABILITIES[provider].links && live.has(provider);

// What the client has for its workflows: the status the needs read, the business values for placeholders, its webhooks, and whether
// its agency is a demo (sends are recorded, never made). One query (Task 99): the client with its first location, sending settings,
// connections, webhooks and payment settings embedded, each through row-level security as before.
export async function clientFacts(supabase: Supabase, clientId: number) {
  // Task R5b-3: {{business.booking_link}} is the client's default booking page when one takes bookings (bookingLink)
  const [read, page] = await Promise.all([
    supabase
        .from("clients")
        .select(
          `name, timezone, booking_url, review_url, pack_key, agencies!clients_agency_id_fkey(is_demo), locations(phone, address),
           messaging_settings(email_provider, sms_provider, a2p_status, a2p_provider), connections(provider, status, scopes, account_ref),
           webhook_endpoints(id, name, direction, field_list), payment_settings(default_provider)`,
        )
        .eq("id", clientId)
        .order("id", { referencedTable: "locations" })
        .limit(1, { referencedTable: "locations" })
        .order("name", { referencedTable: "webhook_endpoints" })
        .maybeSingle(),
    supabase.rpc("client_booking_path", { p_client_id: clientId }),
  ]);
  const business = row(read, "load the client") ?? notFound();
  // Ruling EN970 (F2-P): a funding client of Trifecta's own agency sends its workflow's own texts (through the offer check) and its amounts
  const ownFunding = business.pack_key === "funding" && (await getOwnAgencyClient(clientId));
  const bookingPage = row(page, "load the booking link");
  const settingsRow = one(business.messaging_settings);
  const sending: Sending = settingsRow ? { email_provider: settingsRow.email_provider, sms_provider: settingsRow.sms_provider } : null;
  const connectionRows = business.connections ?? [];
  const live = new Set(connectionRows.filter((c) => c.status === "connected").map((c) => c.provider));
  const hooks: Endpoint[] = business.webhook_endpoints ?? [];
  const payment = one(business.payment_settings);
  const status: Omit<NeedsStatus, "gaps"> = {
    ...sendingReady(sending, connectionRows),
    sending,
    // gate 5: the approval counts only for the provider that texts (a Twilio approval never opens GoHighLevel texts, Task 70)
    a2p: settingsRow && settingsRow.a2p_provider === (settingsRow.sms_provider ?? "twilio") ? settingsRow.a2p_status : "not_started",
    // Task 24: the default provider makes payment links and its connection works (Manual makes none)
    payments: payLinks(payment?.default_provider ?? "manual", live),
    paymentManual: (payment?.default_provider ?? "manual") === "manual", // Task 26 review M8
    // Google Calendar (Task 22): the Google connection works and allows adding events
    calendar: connectionRows.some((c) => c.provider === "google" && c.status === "connected" && (c.scopes ?? []).includes(GOOGLE_SCOPES.calendar)),
    // a connector is set up when its connection works; webhooks when the client has a webhook of its own
    connected: new Set([...live, ...(hooks.length ? ["webhooks"] : [])]),
    statusOnly: isStatusOnly(business.pack_key), // gate 2a's clients (Task 30 fix round 1, M1)
    ghlOnly: twilioOff(business.pack_key), // credit repair: GoHighLevel only (Ruling EN962)
    funding: business.pack_key === "funding" && !ownFunding, // its workflow texts never go (review I3), but ours (EN970)
    ownFunding,
  };
  const context: PlaceholderContext = {
    client: { name: business.name, timezone: business.timezone, booking_url: bookingLink(bookingPage, business.booking_url), review_url: business.review_url },
    location: one(business.locations),
    contact: null,
    appointment: null,
    invoice: null,
    owner: null,
    drafts: {},
    event: {},
    vars: {},
  };
  // the address email goes out from (Task 81's "From name" shows it): the Google account saved at connect time when Gmail sends (EN96),
  // the From address on the client's verified domain when Resend sends (Task 58)
  const fromConnection = ({ gmail: "google", resend: "resend" } as Record<string, string | undefined>)[sending?.email_provider ?? ""];
  const fromAddress = fromConnection ? (connectionRows.find((c) => c.provider === fromConnection)?.account_ref ?? null) : null;
  return { status, context, endpoints: hooks, demo: one(business.agencies)?.is_demo === true, fromAddress, ownFunding };
}

// A draft or a version as the list reads it; one that does not read (written outside the app) describes nothing.
// A run's wait for a person's decision that is not decided yet (Task 32; the executor's wait, step.ts).
const waitsForApproval = (wait: unknown): boolean => {
  const w = (wait && typeof wait === "object" ? wait : {}) as Record<string, unknown>;
  return w.event === "approval.decided" && !("fired" in w) && !("stop" in w);
};

const draftOf = (raw: unknown): WorkflowDefinition | null => {
  const parsed = parseDefinition(raw, "draft");
  return parsed.ok ? parsed.def : null;
};

// The list: every workflow of the client not in the trash (with `deleted`, the trash too, for the list's Deleted view), by name, with its
// run counts and what it needs. A published workflow is described by its live version, the one runs start on; a workflow never published by
// its draft; a draft that differs from the live version is marked (EN54); both are read as drafts first, so they compare in one shape.
export async function loadWorkflows(clientId: number, { deleted = false }: { deleted?: boolean } = {}): Promise<WorkflowRow[]> {
  const supabase = await createServerSupabase();
  const query = supabase.from("workflows").select("id, name, enabled, draft, current_version_id, folder_id, deleted_at").eq("client_id", clientId);
  const [client, workflowRows, countRows, facts, pipelineRows, stageRows] = await Promise.all([
    getClient(clientId),
    (deleted ? query : query.is("deleted_at", null)).order("name").order("id"),
    supabase.rpc("workflow_run_counts", { p_client_id: clientId }),
    clientFacts(supabase, clientId),
    supabase.from("pipelines").select("id, key, name").eq("client_id", clientId),
    supabase.from("pipeline_stages").select("pipeline_id, key, name").eq("client_id", clientId),
  ]);
  // the client's own names for the pipelines and stages a trigger names ("A deal enters the stage Won in the Sales pipeline")
  const stages = rows(stageRows, "load the stages");
  const pipelines = rows(pipelineRows, "load the pipelines").map((p) => ({ key: p.key, name: p.name, stages: stages.filter((s) => s.pipeline_id === p.id) }));
  const names: DescribeNames = { pipeline: (key) => pipelines.find((p) => p.key === key), endpoint: (id) => facts.endpoints.find((e) => e.id === id)?.name };
  const starts = (def: WorkflowDefinition) => whenWords(def.triggers.map((t) => triggerSpec(t.kind)?.describe(t.params, names) ?? "A trigger that is not available"));
  const workflows = rows(workflowRows, "load the workflows");
  const currentIds = workflows.flatMap((w) => (w.current_version_id === null ? [] : [w.current_version_id]));
  const versions = currentIds.length
    ? rows(await supabase.from("workflow_versions").select("id, version, definition").eq("client_id", clientId).in("id", currentIds), "load the versions")
    : [];
  const versionOf = new Map(versions.map((v) => [v.id, v]));
  const counts = new Map(rows(countRows, "load the run counts").map((c) => [c.workflow_id, c]));
  return workflows.map((w) => {
    const live = w.current_version_id === null ? undefined : versionOf.get(w.current_version_id);
    const def = draftOf(live ? live.definition : w.draft);
    const count = counts.get(w.id);
    return {
      id: w.id,
      name: w.name,
      enabled: w.enabled,
      version: live?.version ?? null,
      starts: def ? starts(def) : "Nothing starts it yet",
      steps: def ? walkNodes(def).length : 0,
      kinds: def ? [...new Set(def.triggers.map((t) => t.kind))] : [],
      active: count?.active ?? 0,
      waiting: count?.waiting ?? 0,
      failed: count?.failed ?? 0,
      lastRun: count?.last_run_at ? formatDateTime(count.last_run_at, client.timezone) : null,
      needs: def ? workflowNeeds(def, { ...facts.status, gaps: placeholderGaps(def, facts.context) }) : [],
      hints: def ? workflowHints(def, { ...facts.status, gaps: [] }) : [],
      // both read the same way first, so only a real change counts (defaults filled in, keys in one order)
      unpublished: !!live && JSON.stringify(draftOf(live.definition)) !== JSON.stringify(draftOf(w.draft)),
      folderId: w.folder_id,
      deleted: w.deleted_at ? deletedWords(w.deleted_at, client.timezone) : null,
    };
  });
}

/** The client's workflow folders (Task 97), through row-level security: every member reads them. */
export async function loadFolders(clientId: number): Promise<FolderRecord[]> {
  const supabase = await createServerSupabase();
  return rows(await supabase.from("workflow_folders").select("id, parent_id, name, position").eq("client_id", clientId), "load the folders");
}

/** Where the client stands with a template: not added, added (its workflow), or its workflow is in Deleted (it keeps its key for 90 days). */
export type CardState = { kind: "new" } | { kind: "added"; id: number; enabled: boolean } | { kind: "deleted" };

/** One ready-made workflow on the start page (Task 95c): its goal and words (goals.ts; else its name and "Starts when …"), its step strip
 *  (the first trigger's kind, then each top-level step's icon token), the preview's sentences, what it needs for this client, and whether the
 *  client has it. */
export type ReadyMade = {
  key: string;
  name: string;
  goal: Goal | null;
  title: string;
  when: string; // shown in bold, then `rest`; empty for a template with no goal words
  rest: string;
  size: string; // "6 steps"
  trigger: string;
  strip: string[];
  steps: string[];
  needs: string[];
  state: CardState;
};

// The start page's ready-made workflows (Task 95c), from the newest version of each pack (EN64): `own` are those of the client's pack (every
// template for a client on no pack), by goal; `other` every other pack's (EN82 keeps funding's and credit repair's to their own clients),
// which any member may still add (EN81). Each says what it needs for this client: the connections and business values the list checks, and
// the pipelines and fields it names that the client lacks.
export async function loadReadyMade(clientId: number): Promise<{ packName: string | null; own: ReadyMade[]; other: ReadyMade[] }> {
  const supabase = await createServerSupabase();
  const [client, packRows, facts, pipelineRows, stageRows, fieldRows, keyedRows, agencyOwn] = await Promise.all([
    getClient(clientId),
    supabase.from("packs").select("key, version, name, definition"),
    clientFacts(supabase, clientId),
    supabase.from("pipelines").select("id, key").eq("client_id", clientId),
    supabase.from("pipeline_stages").select("pipeline_id, key").eq("client_id", clientId),
    supabase.from("field_definitions").select("object, key").eq("client_id", clientId),
    // the client's workflows made from a template, in Deleted too: a deleted workflow keeps its key for 90 days (Task 78)
    supabase.from("workflows").select("id, key, enabled, deleted_at").eq("client_id", clientId).not("key", "is", null),
    isAgencyOwnClient(supabase, clientId),
  ]);
  const packs = latestPacks(rows(packRows, "load the templates"));
  const stages = rows(stageRows, "load the stages");
  const records = {
    pipelines: rows(pipelineRows, "load the pipelines").map((p) => ({ key: p.key, stages: stages.filter((s) => s.pipeline_id === p.id).map((s) => s.key) })),
    fields: rows(fieldRows, "load the custom fields"),
  };
  const keyed = new Map(rows(keyedRows, "load the workflows").map((w) => [w.key, w]));
  const stateOf = (key: string): CardState => {
    const found = keyed.get(key);
    return !found ? { kind: "new" } : found.deleted_at ? { kind: "deleted" } : { kind: "added", id: found.id, enabled: found.enabled };
  };
  const card = (t: GalleryTemplate): ReadyMade => {
    const words = templateGoal(t.key);
    const count = walkNodes(t.definition).length;
    return {
      key: t.key,
      name: t.name,
      goal: words?.goal ?? null,
      title: words?.title ?? t.name,
      when: words?.when ?? "",
      rest: words?.rest ?? startsWords(t.triggers),
      size: `${count} ${count === 1 ? "step" : "steps"}`,
      trigger: t.definition.triggers[0]?.kind ?? "",
      strip: t.definition.nodes.map((node) => (node.type === "action" ? node.kind : node.type)),
      steps: t.steps,
      needs: [...workflowNeeds(t.definition, { ...facts.status, gaps: placeholderGaps(t.definition, facts.context) }), ...recordNeeds(t, records)],
      state: stateOf(t.key),
    };
  };
  // the agency's billing templates only for the agency's own client (95-3 review m7)
  const templates = galleryFor(packs, client.pack_key).filter((t) => agencyOwn || !agencyOnly(t));
  const mine = (t: GalleryTemplate) => client.pack_key === null || t.packKeys.includes(client.pack_key);
  const rank = (c: ReadyMade) => (c.goal ? GOALS.indexOf(c.goal) : GOALS.length);
  return {
    packName: packs.find((pack) => pack.key === client.pack_key)?.name ?? null,
    own: templates.filter(mine).map(card).sort((a, b) => rank(a) - rank(b)),
    other: templates.filter((t) => !mine(t)).map(card),
  };
}

/** The list's "n more ready-made workflows" (95-1 review M3): the templates of the newest version of the client's pack (picked in SQL, one
 *  row) that the client has no workflow for (one in Deleted counts as had). Null when it cannot be counted (no pack, or a read failed): the
 *  list then says its sentence without a number, and never fails for it. */
export async function countNotAdded(clientId: number): Promise<{ packName: string; notAdded: number } | null> {
  try {
    const client = await getClient(clientId);
    if (!client.pack_key) return null;
    const supabase = await createServerSupabase();
    const [packRow, keyedRows, agencyOwn] = await Promise.all([
      supabase.from("packs").select("key, name, definition").eq("key", client.pack_key).order("version", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("workflows").select("key").eq("client_id", clientId).not("key", "is", null),
      isAgencyOwnClient(supabase, clientId),
    ]);
    const pack = row(packRow, "load the client's pack");
    if (!pack) return null;
    // what the start page offers: the agency's billing templates only to the agency's own client (95-3 re-review)
    const had = new Set([...rows(keyedRows, "load the workflows").map((w) => w.key), ...(agencyOwn ? [] : agencyOnlyKeys(pack))]);
    return { packName: pack.name, notAdded: packTemplateKeys(pack).filter((key) => !had.has(key)).length };
  } catch (error) {
    console.error("could not count the ready-made workflows", { code: error instanceof Error ? error.name : typeof error });
    return null;
  }
}

export type StepCounts = Record<string, { reached: number; held: number; failed: number }>;

/** The runs that took each path of an A/B split (Task 75) over the last 30 days, by the path's id (EN72): { p_ab12cd34: 52, p_ef56gh78: 48 }.
 *  A path no run took is not in it. The id stays with a path through renames and moves, so its count does too, and a path taken out of the
 *  split drops out. One grouped query (workflow_split_counts), through the member's row-level security, test runs left out. */
export async function splitCounts(workflowId: number, nodeId: string): Promise<Record<string, number>> {
  const supabase = await createServerSupabase();
  const found = rows(await supabase.rpc("workflow_split_counts", { p_workflow_id: workflowId, p_node_id: nodeId }), "load the split counts");
  return Object.fromEntries(found.map(({ path_id, runs }) => [path_id, runs]));
}

export type BuilderOptions = {
  pipelines: { key: string; name: string; stages: { key: string; name: string }[] }[];
  fields: { object: string; key: string; label: string; type: string; options: unknown }[]; // type and options: Task 73's conditions
  tags: string[];
  team: { id: string; email: string }[];
  endpoints: Endpoint[];
  connected: string[];
  email: boolean;
  sms: boolean;
  sending: Sending;
  fromAddress: string | null; // the address email goes out from, when the client's sender has one (Task 81)
  // the client's other workflows not in the trash (Task 76): "Add to another workflow" can choose one that is on with a "Started from a
  // contact" trigger (`manual`, from its live version), "Remove from a workflow" any of them
  workflows: { id: number; key: string | null; name: string; enabled: boolean; manual: boolean }[];
  // the client's signing templates not archived (Task 85b): "Send a document to sign" chooses one
  templates: { id: number; name: string }[];
  // the client's own appointment statuses (Task R5d-4): "Appointment status changes" chooses one by key (an archived one is marked)
  statuses: { key: string; name: string }[];
};

/** Whether this client is its agency's own (agencies.alert_client_id, Task 21): only there are the agency's billing step and trigger offered
 *  (95-1 review M4). Read through the member's row-level security; anything unreadable counts as not, which only hides those two. */
export async function isAgencyOwnClient(supabase: Supabase, clientId: number): Promise<boolean> {
  const { data, error } = await supabase.from("clients").select("agencies!clients_agency_id_fkey(alert_client_id)").eq("id", clientId).maybeSingle();
  if (error || !data) return false;
  const agency = data.agencies as { alert_client_id: number | null } | { alert_client_id: number | null }[] | null;
  return (Array.isArray(agency) ? agency[0] : agency)?.alert_client_id === clientId;
}

/** What the builder says about the AI steps (Task 33): "off" for a funding or credit client (aiOff: but our own agency's funding client,
 *  Ruling EN970), "addon" without the AI add-on, else "ready" with this month's use against the cap (ai_status; null: no cap, our own
 *  agency's client). Unread (null): the step says nothing, and the engine still checks when it runs. */
export type BuilderAi = { access: "ready" | "addon" | "off"; usedCents: number; capCents: number | null } | null;
export function builderAi(off: boolean, status: unknown): BuilderAi {
  const s = status as { addon?: unknown; used_microcents?: unknown; cap_cents?: unknown } | null;
  if (off) return { access: "off", usedCents: 0, capCents: 0 };
  if (!s || typeof s.used_microcents !== "number" || (typeof s.cap_cents !== "number" && s.cap_cents !== null)) return null;
  return { access: s.addon === true ? "ready" : "addon", usedCents: Math.ceil(s.used_microcents / 1_000_000), capCents: s.cap_cents };
}

// The builder: the draft as stored with the updated_at the next save must name, the versions, the step counts of the last 30 days, the
// choices its fields offer, and for owners and admins how many live runs sit on an older version. A workflow of another client, one
// in the trash or one that does not exist is a 404.
// Task 99: everything that needs only the ids is read with the workflow itself (one round), then what needs the workflow (its live
// version, the split counts and the runs on an older version) together.
export async function loadWorkflow(clientId: number, workflowId: number) {
  const supabase = await createServerSupabase();
  // the team (three reads in a row: the client, its members, their emails) starts now and is awaited with the second round
  const teamRead = getClientTeam(clientId);
  teamRead.catch(() => {}); // awaited below; a workflow that is not found returns first
  const [workflowRow, client, powers, versionRows, countRows, facts, pipelineRows, stageRows, fieldRows, workflowRows, listRows, templateRows, agencyOwn, aiRow, statusRows] = await Promise.all([
    supabase
      .from("workflows")
      .select("id, name, draft, updated_at, enabled, current_version_id, trigger_kinds")
      .eq("client_id", clientId)
      .eq("id", workflowId)
      .is("deleted_at", null)
      .maybeSingle(),
    getClient(clientId),
    getClientPowers(clientId),
    supabase.from("workflow_versions").select("id, version, published_at").eq("client_id", clientId).eq("workflow_id", workflowId).order("version", { ascending: false }),
    supabase.rpc("workflow_step_counts", { p_workflow_id: workflowId }),
    clientFacts(supabase, clientId),
    supabase.from("pipelines").select("id, key, name").eq("client_id", clientId).order("position").order("id"),
    supabase.from("pipeline_stages").select("pipeline_id, key, name").eq("client_id", clientId).order("position").order("id"),
    supabase.from("field_definitions").select("object, key, label, type, options").eq("client_id", clientId).in("object", ["contact", "opportunity"]).order("position").order("id"),
    supabase.from("workflows").select("id, key, name, enabled, trigger_kinds").eq("client_id", clientId).is("deleted_at", null).neq("id", workflowId).order("name").order("id"),
    supabase.from("segments").select("id, name").eq("client_id", clientId).order("name").order("id"),
    supabase.from("signing_templates").select("id, name").eq("client_id", clientId).is("archived_at", null).order("name").order("id"),
    isAgencyOwnClient(supabase, clientId),
    supabase.rpc("ai_status", { p_client_id: clientId }),
    supabase.from("appointment_statuses").select("key, name, archived_at").eq("client_id", clientId).eq("custom", true).order("sort").order("id"), // Task R5d-4
  ]);
  const workflow = row(workflowRow, "load the workflow") ?? notFound();
  const versions = rows(versionRows, "load the versions");
  const stages = rows(stageRows, "load the stages");
  // each split of the draft: the runs per path id (the card shows them beside the shares)
  const draft = draftOf(workflow.draft);
  const splitIds = draft ? walkNodes(draft).flatMap(({ node }) => (node.type === "split" ? [node.id] : [])) : [];
  const current = versions.find((v) => v.id === workflow.current_version_id) ?? null;
  const [liveRow, splitRows, olderRuns, team] = await Promise.all([
    // the live version's definition: the header says "with changes not published" while the draft differs from it (Task 95e)
    workflow.current_version_id === null
      ? null
      : supabase.from("workflow_versions").select("definition").eq("client_id", clientId).eq("id", workflow.current_version_id).maybeSingle(),
    Promise.all(splitIds.map(async (id) => [id, await splitCounts(workflowId, id)] as const)),
    // a preview count only (nothing moves); staff may not move runs, so they are not asked
    powers.admin && current && versions.length > 1
      ? supabase.rpc("workflow_move_runs", { p_workflow_id: workflowId, p_apply: false }).then((result) => row(result, "count the running contacts") ?? 0)
      : 0,
    teamRead,
  ]);
  const splits = Object.fromEntries(splitRows);
  const live = liveRow ? (row(liveRow, "load the live version")?.definition ?? null) : null;
  const options: BuilderOptions = {
    pipelines: rows(pipelineRows, "load the pipelines").map((p) => ({ key: p.key, name: p.name, stages: stages.filter((s) => s.pipeline_id === p.id).map(({ key, name }) => ({ key, name })) })),
    fields: rows(fieldRows, "load the custom fields"),
    tags: client.tag_options ?? [],
    team: team.map((member) => ({ id: member.userId, email: member.email })),
    endpoints: facts.endpoints,
    connected: [...facts.status.connected],
    email: facts.status.email,
    sms: facts.status.sms,
    sending: facts.status.sending,
    fromAddress: facts.fromAddress,
    workflows: rows(workflowRows, "load the workflows").map((w) => ({ id: w.id, key: w.key, name: w.name, enabled: w.enabled, manual: w.trigger_kinds.includes("manual") })),
    templates: rows(templateRows, "load the signing templates"),
    statuses: rows(statusRows, "load the statuses").map((s) => ({ key: s.key, name: s.archived_at ? `${s.name} (archived)` : s.name })),
  };
  return {
    workflow: { id: workflow.id, name: workflow.name, draft: workflow.draft as unknown, updatedAt: workflow.updated_at, enabled: workflow.enabled, currentVersion: current?.version ?? null, live: live as unknown },
    versions: versions.map((v) => ({ version: v.version, publishedAt: formatDateTime(v.published_at, client.timezone) })),
    splits,
    counts: Object.fromEntries(rows(countRows, "load the step counts").map((c) => [c.node_id, { reached: c.reached, held: c.held, failed: c.failed }])) as StepCounts,
    canManage: powers.admin,
    olderRuns,
    // Ruling EN970 (F2-P): our own agency's funding client has AI steps and may send the invoice total (ownFunding)
    client: { name: client.name, timezone: client.timezone, statusOnly: isStatusOnly(client.pack_key), ownFunding: facts.ownFunding, agencyOwn, ai: builderAi(aiOff(client.pack_key, facts.ownFunding), aiRow.data) },
    options,
    // what the workflow still needs, worked out in the builder as the draft changes (workflowNeeds, as the list reads it): the publish
    // dialog lists it (Task 95k)
    needs: { status: { ...facts.status, connected: [...facts.status.connected] }, context: facts.context },
    // "Add contacts" (Task 77): the client's saved lists, and whether the live workflow takes contacts by hand (on, with a "Started from
    // a contact" trigger, which only a contact workflow can publish); the database checks both again
    bulk: { lists: rows(listRows, "load the saved lists"), startable: workflow.enabled && workflow.trigger_kinds.includes("manual") },
  };
}

// ---------------------------------------------------------------- the run log and a contact's runs (Task 14)

export const RUN_STATUSES = { active: "Active", paused: "Paused", failed: "Failed", completed: "Completed", exited: "Ended" } as const;
export const STEP_RESULTS = { done: "step_done", failed: "step_failed", unknown: "step_unknown", held: "held", blocked: "blocked", skipped: "skipped" } as const;
export const PAGE_SIZES = [25, 50, 100] as const;

// The run log's filters, read from the address: codes, numbers and dates only, never contact data (rulings 30, 48).
export type RunLogFilters = {
  view: "runs" | "steps";
  status: keyof typeof RUN_STATUSES | null;
  version: number | null;
  from: string | null; // YYYY-MM-DD, a day in the client's zone
  to: string | null;
  size: (typeof PAGE_SIZES)[number];
  run: number | null; // the run whose timeline is open
  step: string | null; // a step id (steps view)
  result: keyof typeof STEP_RESULTS | null;
};

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
const day = (text: string) => (/^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) && new Date(`${text}T00:00:00Z`).toISOString().startsWith(text) ? text : null);
const whole = (text: string) => (/^\d{1,9}$/.test(text) && Number(text) > 0 ? Number(text) : null);
const keyOf = <T extends object>(map: T, text: string) => (Object.hasOwn(map, text) ? (text as keyof T & string) : null);

export function parseRunFilters(query: Record<string, string | string[] | undefined>): RunLogFilters {
  const size = Number(first(query.size));
  return {
    view: first(query.view) === "steps" ? "steps" : "runs",
    status: keyOf(RUN_STATUSES, first(query.status)),
    version: whole(first(query.version)),
    from: day(first(query.from)),
    to: day(first(query.to)),
    size: (PAGE_SIZES as readonly number[]).includes(size) ? (size as RunLogFilters["size"]) : 25,
    run: whole(first(query.run)),
    step: /^n_[a-z0-9]{6,16}$/.test(first(query.step)) ? first(query.step) : null,
    result: keyOf(STEP_RESULTS, first(query.result)),
  };
}

// A step by its place and words, from the definition the run is on: "Step 2: Send an email «Thanks for your request»".
function stepNames(def: WorkflowDefinition | null) {
  const list = def ? walkNodes(def).map(({ node }) => node) : [];
  const find = (id: string) => list.findIndex((node) => node.id === id);
  return {
    title(id: string | null): string {
      if (id === null) return "—";
      const at = find(id);
      if (at < 0) return "A step no longer in the workflow";
      const node = list[at]!;
      const label = stepLabel(node);
      const name = stepName(node);
      return `Step ${at + 1}: ${label}${name === label ? "" : ` «${name}»`}`;
    },
    name(id: string): string {
      const node = list[find(id)];
      return node ? stepName(node) : "a step";
    },
    // a split's path by its id (EN72): its name now, undefined when the path is gone
    path(id: string, pathId: string): string | undefined {
      const node = list[find(id)];
      return node?.type === "split" ? node.paths.find((p) => p.id === pathId)?.label.trim() || undefined : undefined;
    },
    branch(id: string, index: number): string {
      const node = list[find(id)];
      return (node?.type === "if_else" ? node.branches[index]?.label.trim() : node?.type === "split" ? node.paths[index]?.label.trim() : "") || `Path ${index + 1}`;
    },
  };
}

const TIMELINE_LINES = 300;
const RUN_COLUMNS = "id, contact_id, subject_type, subject_id, status, node_id, version_id, trigger_id, started_by, job_id, test, next_run_at, error_code, started_at, updated_at";
type RunRecord = {
  id: number;
  contact_id: number | null;
  subject_type: string;
  subject_id: number;
  status: string;
  node_id: string | null;
  version_id: number | null;
  trigger_id: string | null;
  started_by: string | null;
  job_id: number | null;
  test: boolean;
  next_run_at: string | null;
  error_code: string | null;
  started_at: string;
  updated_at: string;
};
type EventRecord = { id: number; kind: string; reason_code: string | null; detail: unknown; node_id: string | null; created_at: string; test: boolean };

// Each time as people say it ("5 minutes ago", "in 2 hours"; Task 95l) with the full date and time beside it (`…Full`) for its tooltip.
export type RunRow = {
  id: number;
  contact: string;
  status: string;
  reason: string;
  step: string;
  nextAt: string;
  nextFull: string | null;
  updated: string;
  updatedFull: string;
  started: string;
  startedFull: string;
  test: boolean;
};
export type LogLine = { id: number; when: string; text: string; by: string | null };
// A bulk add in the run log (Task 77): its list, its counts (started + skipped + waiting + cancelled = contacts), the next batch's time
// and where it stands, in words.
export type BulkRow = { id: number; label: string; total: number; started: number; skipped: number; waiting: number; next: string; state: string; canCancel: boolean };
const BULK_ROWS = 10;

// One workflow's run log: its runs (newest first) or its step results, a run's timeline, the step choices and the events set aside.
// Everything is read through row-level security as the member, and every name is joined in here, at render time.
export async function loadRunLog(clientId: number, workflowId: number, filters: RunLogFilters) {
  const supabase = await createServerSupabase();
  const workflow =
    row(
      await supabase
        .from("workflows")
        .select("id, name, draft, enabled, enabled_at, current_version_id, trigger_kinds")
        .eq("client_id", clientId)
        .eq("id", workflowId)
        .is("deleted_at", null)
        .maybeSingle(),
      "load the workflow",
    ) ?? notFound();
  const [client, powers, team, versionRows, setAsideRows, jobRows, pipelineRows, stageRows, endpointRows] = await Promise.all([
    getClient(clientId),
    getClientPowers(clientId),
    getClientTeam(clientId),
    supabase.from("workflow_versions").select("id, version").eq("client_id", clientId).eq("workflow_id", workflowId).order("version", { ascending: false }),
    supabase.rpc("workflow_set_aside_events", { p_workflow_id: workflowId }),
    supabase
      .from("enrollment_jobs")
      .select("id, selection_label, total, created_at, cancelled_at, cancelled_contacts")
      .eq("client_id", clientId)
      .eq("workflow_id", workflowId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(BULK_ROWS),
    // the client's names for what a run's trigger names, so "Started when" never shows keys (Task 92-10b, C109)
    supabase.from("pipelines").select("id, key, name").eq("client_id", clientId),
    supabase.from("pipeline_stages").select("pipeline_id, key, name").eq("client_id", clientId),
    supabase.from("webhook_endpoints").select("id, name").eq("client_id", clientId),
  ]);
  const zone = client.timezone;
  const stages = rows(stageRows, "load the stages");
  const pipelines = rows(pipelineRows, "load the pipelines").map((p) => ({ key: p.key, name: p.name, stages: stages.filter((s) => s.pipeline_id === p.id) }));
  const endpoints = rows(endpointRows, "load the webhooks");
  const triggerNames: DescribeNames = { pipeline: (key) => pipelines.find((p) => p.key === key), endpoint: (id) => endpoints.find((e) => e.id === id)?.name };
  const when = (iso: string) => formatDateTime(iso, zone);
  const versions = rows(versionRows, "load the versions");
  const emails = new Map(team.map((m) => [m.userId, m.email]));
  const memberName = (id: string) => emails.get(id) || FORMER_MEMBER;
  const draft = draftOf(workflow.draft);

  // definitions, read once, of the versions the page names; a test run ran the draft (no version)
  const defs = new Map<number, WorkflowDefinition | null>();
  async function readDefs(ids: (number | null | undefined)[]) {
    const wanted = [...new Set(ids.filter((id): id is number => typeof id === "number" && !defs.has(id)))];
    if (!wanted.length) return;
    const found = rows(await supabase.from("workflow_versions").select("id, definition").eq("client_id", clientId).in("id", wanted), "load the versions");
    for (const v of found) defs.set(v.id, draftOf(v.definition));
  }
  const defOf = (versionId: number | null) => (versionId === null ? draft : (defs.get(versionId) ?? null));
  const versionIdOf = (number: number | null) => (number === null ? null : (versions.find((v) => v.version === number)?.id ?? null));

  // the runs, unless the steps view is open
  let runs: RunRecord[] = [];
  let total = 0;
  if (filters.view === "runs") {
    let query = supabase.from("enrollments").select(RUN_COLUMNS, { count: "exact" }).eq("client_id", clientId).eq("workflow_id", workflowId);
    if (filters.status) query = query.eq("status", filters.status);
    if (filters.version !== null) query = query.eq("version_id", versionIdOf(filters.version) ?? -1);
    const from = filters.from && wallClockToIso(`${filters.from}T00:00`, zone);
    const to = filters.to && wallClockToIso(`${addDays(filters.to, 1)}T00:00`, zone);
    if (from) query = query.gte("started_at", from);
    if (to) query = query.lt("started_at", to);
    const result = await query.order("started_at", { ascending: false }).order("id", { ascending: false }).limit(filters.size);
    runs = rows(result, "load the runs");
    total = result.count ?? runs.length;
  }

  // the open run and its history
  const open: RunRecord | null = filters.run
    ? row(await supabase.from("enrollments").select(RUN_COLUMNS).eq("client_id", clientId).eq("workflow_id", workflowId).eq("id", filters.run).maybeSingle(), "load the run")
    : null;
  // the newest 300 lines, shown oldest first (one more is read to know whether older ones were left out)
  const newest = open
    ? rows(
        await supabase
          .from("enrollment_events")
          .select("id, kind, reason_code, detail, node_id, created_at, test, actor_user_id")
          .eq("client_id", clientId)
          .eq("enrollment_id", open.id)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(TIMELINE_LINES + 1),
        "load the run's history",
      )
    : [];
  const history = newest.slice(0, TIMELINE_LINES).reverse();

  // the step results (steps view), newest first; test lines are left out, as in the cards' counts
  let results: (EventRecord & { enrollment_id: number | null; version: number | null })[] = [];
  let resultRuns = new Map<number, Pick<RunRecord, "contact_id" | "subject_type" | "subject_id">>();
  if (filters.view === "steps") {
    let query = supabase
      .from("enrollment_events")
      .select("id, enrollment_id, version, kind, reason_code, detail, node_id, created_at, test")
      .eq("client_id", clientId)
      .eq("workflow_id", workflowId)
      .eq("test", false)
      .in("kind", filters.result ? [STEP_RESULTS[filters.result]] : Object.values(STEP_RESULTS));
    if (filters.step) query = query.eq("node_id", filters.step);
    results = rows(await query.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(filters.size), "load the step results");
    const runIds = [...new Set(results.flatMap((e) => (e.enrollment_id === null ? [] : [e.enrollment_id])))];
    if (runIds.length) {
      const found = rows(await supabase.from("enrollments").select("id, contact_id, subject_type, subject_id").eq("client_id", clientId).in("id", runIds), "load the runs");
      resultRuns = new Map(found.map((r) => [r.id, r]));
    }
  }

  await readDefs([...runs.map((r) => r.version_id), open?.version_id, workflow.current_version_id, ...results.map((e) => versionIdOf(e.version))]);

  // the bulk adds (Task 77): the newest ones with their progress, and the list of every bulk add a shown run came from
  const jobs = rows(jobRows, "load the bulk adds");
  const statuses = await Promise.all(
    jobs.map(async (job) => rows(await supabase.rpc("enrollment_job_status", { p_job_id: job.id }), "load a bulk add's progress")[0] ?? { pending: 0, started: 0, skipped: 0, next_at: null }),
  );
  const labels = new Map(jobs.map((job) => [job.id, job.selection_label]));
  const otherJobs = [...new Set([...runs, open].flatMap((r) => (r?.job_id != null && !labels.has(r.job_id) ? [r.job_id] : [])))];
  if (otherJobs.length) {
    for (const job of rows(await supabase.from("enrollment_jobs").select("id, selection_label").eq("client_id", clientId).in("id", otherJobs), "load the bulk adds")) {
      labels.set(job.id, job.selection_label);
    }
  }

  // names and zones of the contacts, and the channel of the messages, the page shows
  const contactIds = [...new Set([...runs.map((r) => r.contact_id), open?.contact_id, ...[...resultRuns.values()].map((r) => r.contact_id)].filter((id): id is number => typeof id === "number"))];
  // the reviews the runs are for (Task 31b): date and stars only, never the reviewer's name; one purged since reads as no longer kept
  const reviewIds = [...new Set([...runs, open, ...resultRuns.values()].flatMap((r) => (r?.subject_type === "review" ? [r.subject_id] : [])))];
  const reviewRows = reviewIds.length ? rows(await supabase.from("reviews").select("id, reviewed_at, rating").eq("client_id", clientId).in("id", reviewIds), "load the reviews") : [];
  const reviews = new Map(reviewRows.map((r) => [r.id, r]));
  const contactRows = contactIds.length
    ? rows(await supabase.from("contacts").select("id, first_name, last_name, email, phone, timezone").eq("client_id", clientId).in("id", contactIds), "load the contacts")
    : [];
  const contacts = new Map(contactRows.map((c) => [c.id, c]));
  const messageIds = [...new Set([...history, ...results].flatMap((e) => {
    const id = (e.detail as { message_id?: unknown } | null)?.message_id;
    return typeof id === "number" ? [id] : [];
  }))];
  const messageRows = messageIds.length ? rows(await supabase.from("messages").select("id, channel, status").eq("client_id", clientId).in("id", messageIds), "load the messages") : [];
  const messages = new Map(messageRows.map((m) => [m.id, m]));
  // the workflows that removed a run (Task 76), by the name they have now
  const removerIds = [...new Set([...history, ...results].flatMap((e) => {
    const id = (e.detail as { by_workflow?: unknown } | null)?.by_workflow;
    return typeof id === "number" ? [id] : [];
  }))];
  const removers = removerIds.length ? rows(await supabase.from("workflows").select("id, name").eq("client_id", clientId).in("id", removerIds), "load the workflows") : [];
  const workflowNames = new Map(removers.map((w) => [w.id, w.name]));
  const nameOf = (id: number | null | undefined) => {
    const contact = typeof id === "number" ? contacts.get(id) : undefined;
    return contact ? contactName(contact) : id ? "A deleted contact" : "No contact";
  };
  // who or what a run is for: its review (Task 31b), else its contact
  const subjectOf = (r: Pick<RunRecord, "contact_id" | "subject_type" | "subject_id"> | undefined) =>
    r?.subject_type === "review" ? reviewSubject(reviews.get(r.subject_id), zone) : nameOf(r?.contact_id);
  const describe = (e: EventRecord, def: WorkflowDefinition | null, contactId: number | null | undefined) => {
    const detail = typeof e.detail === "object" && e.detail !== null && !Array.isArray(e.detail) ? { ...(e.detail as Record<string, unknown>) } : {};
    const message = typeof detail.message_id === "number" ? messages.get(detail.message_id) : undefined;
    if (message) Object.assign(detail, { channel: message.channel, demo: message.status === "demo" });
    const names = stepNames(def);
    // one zone per run: the contact's, else the client's (the zone a test run's own words used)
    const contactZone = typeof contactId === "number" ? (contacts.get(contactId)?.timezone ?? null) : null;
    return describeEvent(
      { ...e, detail },
      { stepLabel: names.name, branchLabel: names.branch, pathLabel: names.path, workflowName: (id) => workflowNames.get(id), zone: contactZone ?? zone, zoneOf: contactZone ? "contact" : "client" },
    );
  };

  const now = Date.now();
  const runRow = (r: RunRecord): RunRow => {
    const def = defOf(r.version_id);
    return {
      id: r.id,
      contact: subjectOf(r),
      // a test run is stored completed whatever it found; it never sent or changed anything
      status: r.test ? "Test finished: nothing was sent" : runStatus(r, now),
      reason: startReason(r, def, memberName, (id) => labels.get(id), triggerNames),
      step: ["active", "paused", "failed"].includes(r.status) ? stepNames(def).title(r.node_id) : "—",
      // a next step whose time has come is due now (the engine takes it on its next minute)
      nextAt: r.status === "active" && r.next_run_at ? (Date.parse(r.next_run_at) <= now ? "Due now" : relativeTime(r.next_run_at, now, zone)) : "—",
      nextFull: r.status === "active" && r.next_run_at ? when(r.next_run_at) : null,
      updated: relativeTime(r.updated_at, now, zone),
      updatedFull: when(r.updated_at),
      started: relativeTime(r.started_at, now, zone),
      startedFull: when(r.started_at),
      test: r.test,
    };
  };

  const current = defOf(workflow.current_version_id) ?? draft;
  const currentNames = stepNames(current);
  const draftNames = stepNames(draft);
  return {
    // Task 31b carry (review I3): a workflow for reviews names its runs by review, and has no contact to search for
    workflow: { id: workflow.id, name: workflow.name, enabled: workflow.enabled, reviews: (current ?? draft)?.settings.subject === "review" },
    canManage: powers.admin,
    // EN75: a workflow turned off, or off and on, since a bulk add was made, or no longer started by hand, starts none of its remaining
    // batches; the list says so
    bulk: jobs.map((job, i): BulkRow => {
      const status = statuses[i]!;
      const { state, stopped } = bulkState(job, status.pending, workflow);
      return {
        id: job.id,
        label: job.selection_label,
        total: job.total,
        started: status.started,
        skipped: status.skipped,
        waiting: status.pending,
        next: status.pending > 0 && !stopped && status.next_at ? when(status.next_at) : "—",
        state,
        // a repeat cancel is allowed: an event a matcher round held during the first one, and gave back, can still be stopped (M4)
        canCancel: powers.admin && status.pending > 0,
      };
    }),
    versions: versions.map((v) => v.version),
    total,
    runs: runs.map(runRow),
    timeline: open
      ? {
          run: runRow(open),
          // Task 23: "Mark replied" for the contact of a run still going (not a test run)
          replyContact: open.status === "active" && !open.test ? open.contact_id : null,
          // Task 31b: a review's run links to the Reviews page while the review is kept
          reviewLink: open.subject_type === "review" && reviews.has(open.subject_id) ? `/clients/${clientId}/reviews` : null,
          lines: history.map((e): LogLine => ({ id: e.id, when: when(e.created_at), text: describe(e, defOf(open.version_id), open.contact_id), by: e.actor_user_id ? memberName(e.actor_user_id) : null })),
          cut: newest.length > TIMELINE_LINES,
        }
      : null,
    results: results.map((e) => {
      const def = defOf(versionIdOf(e.version));
      const run = e.enrollment_id === null ? undefined : resultRuns.get(e.enrollment_id);
      return { id: e.id, step: stepNames(def).title(e.node_id), result: describe(e, def, run?.contact_id), when: when(e.created_at), contact: subjectOf(run), runId: e.enrollment_id };
    }),
    stepOptions: current ? walkNodes(current).map(({ node }) => ({ id: node.id, label: currentNames.title(node.id) })) : [],
    // the steps a found run may sit at, by the current version's names, else the draft's
    labels: Object.fromEntries(
      [...(draft ? walkNodes(draft) : []), ...(current ? walkNodes(current) : [])].map(({ node }) => {
        const title = currentNames.title(node.id);
        return [node.id, title === "A step no longer in the workflow" ? draftNames.title(node.id) : title];
      }),
    ) as Record<string, string>,
    setAside: rows(setAsideRows, "load the events set aside").map((e) => ({
      id: e.id,
      text: `${triggerSpec(e.kind)?.label ?? "An event"}, ${when(e.created_at)}: it could not be checked against this workflow (${finalText(e.error_code)}).`,
    })),
  };
}

// A contact's runs, newest first (test runs left out), each with its workflow's name, status in words, step now and a link to its
// timeline; and the workflows a member may start for the contact by hand (on, with a "Started from a contact" trigger).
export async function loadContactRuns(clientId: number, contactId: number) {
  const supabase = await createServerSupabase();
  const [runResult, workflowRows, liveResult] = await Promise.all([
    supabase
      .from("enrollments")
      .select("id, workflow_id, version_id, status, node_id, error_code, next_run_at, wait")
      .eq("client_id", clientId)
      .eq("contact_id", contactId)
      .eq("test", false)
      .order("started_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(20),
    supabase.from("workflows").select("id, name, enabled, trigger_kinds, deleted_at").eq("client_id", clientId).order("name"),
    // Task 23 fix round 1 (review M4): "Mark replied" while any run of theirs is going, the ones beyond the 20 listed too
    supabase.from("enrollments").select("id", { count: "exact", head: true }).eq("client_id", clientId).eq("contact_id", contactId).eq("test", false).eq("status", "active"),
  ]);
  const runs = rows(runResult, "load the contact's runs");
  rows(liveResult, "count the contact's live runs"); // a failed count is an error page, as every read here
  // Task 32 (review M7): "open Approvals" only on a run this person can decide (approvals_waiting), read only when a run waits for one
  const decides = runs.some((r) => r.status === "active" && waitsForApproval(r.wait))
    ? new Set(rows(await supabase.rpc("approvals_waiting", { p_client_id: clientId }).select("enrollment_id"), "load the approvals").map((a) => a.enrollment_id))
    : new Set<number>();
  const workflows = rows(workflowRows, "load the workflows");
  const versionIds = [...new Set(runs.flatMap((r) => (r.version_id === null ? [] : [r.version_id])))];
  const versionRows = versionIds.length ? rows(await supabase.from("workflow_versions").select("id, definition").eq("client_id", clientId).in("id", versionIds), "load the versions") : [];
  const defs = new Map(versionRows.map((v) => [v.id, draftOf(v.definition)]));
  const names = new Map(workflows.map((w) => [w.id, w.name]));
  // a workflow in the trash (Task 78) has no run log until it is restored: its run points to the Deleted list
  const trashed = new Set(workflows.filter((w) => w.deleted_at !== null).map((w) => w.id));
  const now = Date.now();
  return {
    runs: runs.map((r) => ({
      id: r.id,
      workflow: names.has(r.workflow_id) ? `${names.get(r.workflow_id)}${trashed.has(r.workflow_id) ? " (deleted)" : ""}` : "A deleted workflow",
      status: runStatus(r, now),
      step: ["active", "paused", "failed"].includes(r.status) ? stepNames(r.version_id === null ? null : (defs.get(r.version_id) ?? null)).title(r.node_id) : "—",
      href: trashed.has(r.workflow_id) ? `/clients/${clientId}/workflows?status=deleted` : `/clients/${clientId}/workflows/${r.workflow_id}/runs?run=${r.id}`,
      // Task 32: a run waiting for someone to approve its message links to the Approvals page
      approval: decides.has(r.id) ? `/clients/${clientId}/approvals` : null,
    })),
    startable: workflows.filter((w) => w.enabled && w.deleted_at === null && w.trigger_kinds.includes("manual")).map((w) => ({ id: w.id, name: w.name })),
    // Task 23: "Mark replied" shows while any of their runs is still going
    open: (liveResult.count ?? 0) > 0,
  };
}
