import "server-only";
import { notFound } from "next/navigation";
import { getClient, getClientPowers, row, rows } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { formatDateTime } from "@/lib/format";
import { createServerSupabase } from "@/lib/supabase/server";
import { triggerSpec } from "./catalog";
import { isStatusOnly } from "./content";
import { parseDefinition, type WorkflowDefinition, type WorkflowTrigger } from "./definition";
import { connectionProviders, type NeedsStatus, placeholderGaps, type Sending, workflowNeeds } from "./needs";
import { OPTION_WORDS } from "./registry";

// What the Workflows list and the builder read, through row-level security: a member sees the workflows of the clients they reach.
// Decides what to show only; the database enforces who may publish and switch.

type Supabase = Awaited<ReturnType<typeof createServerSupabase>>;
type Endpoint = { id: number; name: string; direction: string };

export type WorkflowRow = {
  id: number;
  name: string;
  enabled: boolean;
  version: number | null;
  triggers: string[];
  active: number;
  waiting: number;
  failed: number;
  lastRun: string | null;
  needs: string[];
  // the draft differs from the live version (EN54)
  unpublished: boolean;
};

// What the client has for its workflows: the status the needs read, the business values for placeholders, its webhooks.
async function clientFacts(supabase: Supabase, clientId: number) {
  const [client, location, settings, connections, endpoints] = await Promise.all([
    supabase.from("clients").select("name, timezone, booking_url, review_url").eq("id", clientId).maybeSingle(),
    supabase.from("locations").select("phone, address").eq("client_id", clientId).order("id").limit(1).maybeSingle(),
    supabase.from("messaging_settings").select("email_provider, sms_provider, a2p_status").eq("client_id", clientId).maybeSingle(),
    supabase.from("connections").select("provider, status").eq("client_id", clientId),
    supabase.from("webhook_endpoints").select("id, name, direction").eq("client_id", clientId).order("name"),
  ]);
  const business = row(client, "load the client") ?? notFound();
  const settingsRow = row(settings, "load the sending settings");
  const sending: Sending = settingsRow ? { email_provider: settingsRow.email_provider, sms_provider: settingsRow.sms_provider } : null;
  const live = new Set(rows(connections, "load the connections").filter((c) => c.status === "connected").map((c) => c.provider));
  const hooks: Endpoint[] = rows(endpoints, "load the webhooks");
  const status: Omit<NeedsStatus, "gaps"> = {
    // a sender is chosen and its connection works (what a send step checks, Task 9)
    email: !!sending?.email_provider && live.has(connectionProviders(["email_provider"], sending)[0]!),
    sms: live.has(connectionProviders(["sms_provider"], sending)[0]!),
    sending,
    a2p: settingsRow?.a2p_status ?? "not_started",
    payments: false,
    calendar: false,
    esign: false,
    // a connector is set up when its connection works; webhooks when the client has a webhook of its own
    connected: new Set([...live, ...(hooks.length ? ["webhooks"] : [])]),
  };
  const context = {
    client: { name: business.name, timezone: business.timezone, booking_url: business.booking_url, review_url: business.review_url },
    location: row(location, "load the location") ?? null,
    contact: null,
    appointment: null,
    invoice: null,
    owner: null,
    drafts: {},
    event: {},
    vars: {},
  };
  return { status, context, endpoints: hooks };
}

// A trigger in a few words for the list: its label, then the values it is limited to ("Tag added: vip").
function triggerSummary(trigger: WorkflowTrigger, endpoints: Endpoint[]): string {
  const spec = triggerSpec(trigger.kind);
  if (!spec) return "A trigger that is not available";
  const params = typeof trigger.params === "object" && trigger.params !== null ? (trigger.params as Record<string, unknown>) : {};
  const values = spec.fields.flatMap((field) => {
    const value = params[field.key];
    if (field.input === "endpoint" && typeof value === "number") return [endpoints.find((e) => e.id === value)?.name ?? "a webhook"];
    if (typeof value === "string" && value !== "") return [OPTION_WORDS[value] ?? value];
    return typeof value === "number" ? [String(value)] : [];
  });
  return values.length ? `${spec.label}: ${values.join(", ")}` : spec.label;
}

// A draft or a version as the list reads it; one that does not read (written outside the app) describes nothing.
const draftOf = (raw: unknown): WorkflowDefinition | null => {
  const parsed = parseDefinition(raw, "draft");
  return parsed.ok ? parsed.def : null;
};

// The list: every workflow of the client not in the trash, by name, with its run counts and what it needs. A published workflow is
// described by its live version, the one runs start on; a workflow never published by its draft; a draft that differs from the live
// version is marked (EN54). Both are jsonb, which the database writes in one canonical key order, so their texts compare.
export async function loadWorkflows(clientId: number): Promise<WorkflowRow[]> {
  const supabase = await createServerSupabase();
  const [client, workflowRows, countRows, facts] = await Promise.all([
    getClient(clientId),
    supabase.from("workflows").select("id, name, enabled, draft, current_version_id").eq("client_id", clientId).is("deleted_at", null).order("name").order("id"),
    supabase.rpc("workflow_run_counts", { p_client_id: clientId }),
    clientFacts(supabase, clientId),
  ]);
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
      triggers: def ? def.triggers.map((t) => triggerSummary(t, facts.endpoints)) : [],
      active: count?.active ?? 0,
      waiting: count?.waiting ?? 0,
      failed: count?.failed ?? 0,
      lastRun: count?.last_run_at ? formatDateTime(count.last_run_at, client.timezone) : null,
      needs: def ? workflowNeeds(def, { ...facts.status, gaps: placeholderGaps(def, facts.context) }) : [],
      unpublished: !!live && JSON.stringify(live.definition) !== JSON.stringify(w.draft),
    };
  });
}

export type StepCounts = Record<string, { reached: number; held: number; failed: number }>;

export type BuilderOptions = {
  pipelines: { key: string; name: string; stages: { key: string; name: string }[] }[];
  fields: { object: string; key: string; label: string }[];
  tags: string[];
  team: { id: string; email: string }[];
  endpoints: Endpoint[];
  connected: string[];
  email: boolean;
  sms: boolean;
  sending: Sending;
};

// The builder: the draft as stored with the updated_at the next save must name, the versions, the step counts of the last 30 days, the
// choices its fields offer, and for owners and admins how many live runs sit on an older version. A workflow of another client, one
// in the trash or one that does not exist is a 404.
export async function loadWorkflow(clientId: number, workflowId: number) {
  const supabase = await createServerSupabase();
  const workflow =
    row(
      await supabase.from("workflows").select("id, name, draft, updated_at, enabled, current_version_id").eq("client_id", clientId).eq("id", workflowId).is("deleted_at", null).maybeSingle(),
      "load the workflow",
    ) ?? notFound();
  const [client, powers, versionRows, countRows, facts, pipelineRows, stageRows, fieldRows, team] = await Promise.all([
    getClient(clientId),
    getClientPowers(clientId),
    supabase.from("workflow_versions").select("id, version, published_at").eq("client_id", clientId).eq("workflow_id", workflowId).order("version", { ascending: false }),
    supabase.rpc("workflow_step_counts", { p_workflow_id: workflowId }),
    clientFacts(supabase, clientId),
    supabase.from("pipelines").select("id, key, name").eq("client_id", clientId).order("position").order("id"),
    supabase.from("pipeline_stages").select("pipeline_id, key, name").eq("client_id", clientId).order("position").order("id"),
    supabase.from("field_definitions").select("object, key, label").eq("client_id", clientId).in("object", ["contact", "opportunity"]).order("position").order("id"),
    getClientTeam(clientId),
  ]);
  const versions = rows(versionRows, "load the versions");
  const stages = rows(stageRows, "load the stages");
  const current = versions.find((v) => v.id === workflow.current_version_id) ?? null;
  // a preview count only (nothing moves); staff may not move runs, so they are not asked
  const olderRuns =
    powers.admin && current && versions.length > 1 ? (row(await supabase.rpc("workflow_move_runs", { p_workflow_id: workflowId, p_apply: false }), "count the running contacts") ?? 0) : 0;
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
  };
  return {
    workflow: { id: workflow.id, name: workflow.name, draft: workflow.draft as unknown, updatedAt: workflow.updated_at, enabled: workflow.enabled, currentVersion: current?.version ?? null },
    versions: versions.map((v) => ({ version: v.version, publishedAt: formatDateTime(v.published_at, client.timezone) })),
    counts: Object.fromEntries(rows(countRows, "load the step counts").map((c) => [c.node_id, { reached: c.reached, held: c.held, failed: c.failed }])) as StepCounts,
    canManage: powers.admin,
    olderRuns,
    client: { timezone: client.timezone, statusOnly: isStatusOnly(client.pack_key) },
    options,
  };
}
