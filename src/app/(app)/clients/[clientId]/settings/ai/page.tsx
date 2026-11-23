import { notFound } from "next/navigation";
import { AiJobs } from "@/components/ai-jobs";
import { AiRules, type RuleRow } from "@/components/ai-rules";
import { AiSwitch } from "@/components/ai-switch";
import { SettingsHead } from "@/components/page-header";
import { AI_DOORS, AI_JOBS, AI_RUN_STATUS_WORDS, type AiDoor, type AiJob, runCodeWords } from "@/lib/ai/activity-words";
import type { AiRunEnd } from "@/lib/ai/step";
import { canManageBilling, getClient, getMemberRoles, getOwnAccount, param, parseId, row, rows } from "@/lib/data/load";
import { getAiRepliesState } from "@/lib/data/ai-replies";
import { getClientTeam } from "@/lib/data/team";
import { formatCount, formatDateTime, plural } from "@/lib/format";
import { hasAudits } from "@/lib/nav";
import { getEntitlements } from "@/lib/plans/entitlements";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { scopedDb } from "@/lib/sync/scoped-db";
import { localDate } from "@/lib/time";

export const metadata = { title: "AI settings" };

// Task AIO-1 Part A (B3, B4): Settings, AI. Owners and admins only (anyone else gets a 404, as for a page that does not exist; the database
// shows staff no ledger row either). The one-press switch, then AI activity: what ran, newest first, filtered by what and by result, with this
// month's total. No prompt or answer is kept, so none is shown. The month's cost is the client's ai_usage row, which the run ledger's sums
// agree with (tests/integration/ai-runs.test.ts); the calls are the ledger's rows of the month.
// Fix round 1, item 12: under the switch, one switch per AI job this client has (AI_JOBS' `shown`: every client, a funding client, the audit
// account, Trifecta's own prospecting account, or a client with a demo line).
// Fix round 2 (correctness F2, F3): Auto-pilot and the suggestion when a text comes in are pressable only where they can turn on, with
// Settings, AI replies' own values and words (getAiRepliesState); whether the client has a demo line is the service role's read (demo_prospects
// is the owners' to read), so admins see the Demo line job too.
// AIO-1 Part B (B2): the standing rules, under the jobs (owners and admins read them; ai_rules' own select policy says so too).
const SHOWN = 100; // shortcut: the newest 100 runs that match; a page-by-page list when a client runs more in a day
const STATUSES = Object.keys(AI_RUN_STATUS_WORDS) as AiRunEnd["status"][];
const dollars = (microcents: number) =>
  (microcents / 100_000_000).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: microcents > 0 && microcents < 1_000_000 ? 4 : 2 });

export default async function AiSettingsPage({ params, searchParams }: PageProps<"/clients/[clientId]/settings/ai">) {
  const client = await getClient(parseId((await params).clientId));
  if (!canManageBilling(await getMemberRoles(), client.agency_id)) notFound();
  const query = await searchParams;
  const door = Object.hasOwn(AI_DOORS, param(query.door)) ? (param(query.door) as AiDoor) : null;
  const status = STATUSES.find((s) => s === param(query.status)) ?? null;
  const month = `${localDate(new Date(), client.timezone).slice(0, 7)}-01`; // the client's own month, as ai_usage keeps it
  const supabase = await createServerSupabase();
  let list = supabase
    .from("ai_runs")
    .select("id, door, started_at, finished_at, status, input_tokens, output_tokens, cost_microcents, error_code")
    .eq("client_id", client.id)
    .order("started_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(SHOWN);
  if (door) list = list.eq("door", door);
  if (status) list = list.eq("status", status);
  const [off, runs, calls, usage, team, jobsOff, replies, demo, entitlements, prospecting, repliesState, rules] = await Promise.all([
    supabase.from("client_ai_off").select("turned_off_at, turned_off_by").eq("client_id", client.id).maybeSingle(),
    list,
    supabase.from("ai_runs").select("id", { count: "exact", head: true }).eq("client_id", client.id).eq("month", month),
    supabase.from("ai_usage").select("cost_microcents").eq("client_id", client.id).eq("month", month).maybeSingle(),
    getClientTeam(client.id),
    supabase.from("client_ai_jobs_off").select("job").eq("client_id", client.id),
    supabase.from("client_ai_replies").select("auto_pilot, auto_suggest").eq("client_id", client.id).maybeSingle(),
    scopedDb(createAdminSupabase(), client.id).select("demo_prospects", "id").limit(1), // read only, after the owners-and-admins check above
    getEntitlements(client.id),
    getOwnAccount(client.id, client.pack_key),
    getAiRepliesState(client),
    supabase.from("ai_rules").select("id, body, status, active, proposed_by").eq("client_id", client.id).order("id"),
  ]);
  const replied = row(replies, "load Auto-pilot's switch");
  const offJobs = new Set(rows(jobsOff, "load the AI jobs").map((r) => r.job));
  const has = { every: true, funding: client.pack_key === "funding", audits: hasAudits(client.pack_key, entitlements), prospecting, demo: rows(demo, "load the demo line").length > 0 };
  const jobs = (Object.keys(AI_JOBS) as AiJob[]).filter((job) => has[AI_JOBS[job].shown]);
  const jobOn = Object.fromEntries((Object.keys(AI_JOBS) as AiJob[]).map((job) => [job, job === "autopilot" ? replied?.auto_pilot === true : !offJobs.has(job)])) as Record<AiJob, boolean>;
  const switched = row(off, "load the AI switch");
  const shown = rows(runs, "load the AI activity");
  row(calls, "count the AI activity"); // throws on an error; the count comes with the response
  const spent = Number(row(usage, "load this month's AI use")?.cost_microcents ?? 0);
  const who = switched?.turned_off_by ? team.find((m) => m.userId === switched.turned_off_by)?.email || "a former team member" : null;
  const offLine = switched ? `Turned off ${formatDateTime(switched.turned_off_at, client.timezone)}${who ? ` by ${who}` : ""}.` : null;
  const filtered = door !== null || status !== null;
  const email = (id: string | null) => (id ? team.find((m) => m.userId === id)?.email || "a former team member" : null);
  const ruleRows: RuleRow[] = rows(rules, "load the AI rules").map((r) => ({ id: r.id, body: r.body, status: r.status === "proposed" ? "proposed" : "confirmed", active: r.active, proposedBy: email(r.proposed_by) }));

  return (
    <>
      <SettingsHead slug="ai" />
      <AiSwitch clientId={client.id} off={switched !== null} offLine={offLine} />
      <AiJobs clientId={client.id} jobs={jobs} on={jobOn} autoSuggest={replied?.auto_suggest === true} allOff={switched !== null} unavailable={repliesState.unavailable} sent={repliesState.sent} />
      <AiRules clientId={client.id} rules={ruleRows} />
      <section aria-labelledby="ai-activity-title" className="flex min-w-0 flex-col gap-4">
        <h3 id="ai-activity-title" className="section-title">AI activity</h3>
        <p className="meta" data-testid="ai-month">
          {`This month: ${plural(calls.count ?? 0, "call")}, ${dollars(spent)}.`}
        </p>
        <form method="get" className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1 text-sm">
            <label htmlFor="ai-door" className="font-medium">What</label>
            <select id="ai-door" name="door" defaultValue={door ?? ""} className="h-9 rounded-md border bg-background px-2">
              <option value="">Everything</option>
              {Object.entries(AI_DOORS).map(([key, words]) => <option key={key} value={key}>{words}</option>)}
            </select>
          </div>
          <div className="flex flex-col gap-1 text-sm">
            <label htmlFor="ai-status" className="font-medium">Result</label>
            <select id="ai-status" name="status" defaultValue={status ?? ""} className="h-9 rounded-md border bg-background px-2">
              <option value="">Any result</option>
              {STATUSES.map((s) => <option key={s} value={s}>{AI_RUN_STATUS_WORDS[s]}</option>)}
            </select>
          </div>
          <button type="submit" className="h-9 rounded-md border px-3 text-sm font-medium">Show</button>
        </form>
        {shown.length === 0 ? (
          <p className="meta">{filtered ? "Nothing AI ran matches these choices." : "AI has not run for this client yet."}</p>
        ) : (
          <div className="card overflow-x-auto">
            <table className="data-table">
              <caption className="sr-only">{`AI activity, newest first${shown.length === SHOWN ? `: the newest ${SHOWN}` : ""}`}</caption>
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">What</th>
                  <th scope="col">Result</th>
                  <th scope="col" className="text-right">Tokens in</th>
                  <th scope="col" className="text-right">Tokens out</th>
                  <th scope="col" className="text-right">Cost</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap">{formatDateTime(r.started_at, client.timezone)}</td>
                    <td>{AI_DOORS[r.door as AiDoor] ?? "Other"}</td>
                    <td>
                      {r.status === null ? "No result recorded" : AI_RUN_STATUS_WORDS[r.status as AiRunEnd["status"]] ?? r.status}
                      {r.error_code && r.status !== "refused" ? <span className="meta block">{runCodeWords(r.error_code)}</span> : null}
                    </td>
                    <td className="text-right tabular-nums">{formatCount(Number(r.input_tokens))}</td>
                    <td className="text-right tabular-nums">{formatCount(Number(r.output_tokens))}</td>
                    <td className="text-right tabular-nums">{dollars(Number(r.cost_microcents))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
