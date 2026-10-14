// Why a client's workflows need a person, in words, each with where to act (EN61): the banner on the workflow list. The rows come from
// public.workflow_problems(client), which reads the same sources Agency HQ's "Workflow failing" counts, so whoever follows the flag finds
// the reason here. No server imports: the words are built on the server page, but nothing here needs it.
import { PROVIDER_WORDS } from "./needs";

export type ProblemRow = { workflow_id: number | null; reason: string; problems: number; provider: string | null };
export type ProblemLink = { href: string; text: string };
// One banner line: the words, the links (comma-separated), the words after.
export type ProblemLine = { key: string; text: string; links: ProblemLink[]; then: string };

type Named = { id: number; name: string };

// The reasons workflow_problems gives, in the order the banner shows them, with their words and where each workflow's link goes.
const REASONS: Record<string, { text: (count: number) => string; path: string; then: string }> = {
  failed: {
    text: (count) => `${count} ${count === 1 ? "workflow has" : "workflows have"} failed runs: `,
    path: "/runs?status=failed",
    then: ". Retry, skip or remove them in the run log.",
  },
  paused: {
    text: () => "Runs a loop guard paused because the workflow kept starting itself or looping: ",
    path: "/runs?status=paused",
    then: ". Remove them in the run log, then change the step that loops.",
  },
  refused: {
    text: () => "New runs refused in the last 24 hours because one contact already started 10 that day: ",
    path: "",
    then: ". Check what starts the workflow.",
  },
  schedule: { text: () => "A schedule stopped: ", path: "", then: ". An owner or admin can switch the workflow off and on to start it again." },
  stalled: {
    text: () => "Runs stuck on a step that keeps failing: ",
    path: "/runs?status=active",
    then: ". Remove them in the run log and contact support.",
  },
  set_aside: {
    text: () => "Events in the last 24 hours that could not start a workflow: ",
    path: "/runs#set-aside",
    then: ". The run log lists them; contact support if it keeps happening.",
  },
};
const ORDER = ["failed", "paused", "refused", "connection", "schedule", "stalled", "set_aside"];

// The banner's lines for one client: one per reason (a broken connection: one per provider), each naming the workflows it concerns in the
// list's order. A reason this code does not know still gets a line, so the flag is never left unexplained.
export function problemLines(rows: ProblemRow[], workflows: Named[], clientId: number): ProblemLine[] {
  const base = `/clients/${clientId}/workflows`;
  const position = new Map(workflows.map((w, i) => [w.id, i]));
  const nameOf = new Map(workflows.map((w) => [w.id, w.name]));
  const reasons = [...new Set(rows.map((r) => r.reason))].sort(
    (a, b) => (ORDER.indexOf(a) + 1 || ORDER.length + 1) - (ORDER.indexOf(b) + 1 || ORDER.length + 1) || a.localeCompare(b, "en"),
  );
  const lines: ProblemLine[] = [];
  for (const reason of reasons) {
    const mine = rows.filter((r) => r.reason === reason);
    if (reason === "connection") {
      for (const provider of [...new Set(mine.map((r) => r.provider ?? ""))].sort()) {
        lines.push({
          key: `connection:${provider}`,
          text: `${PROVIDER_WORDS[provider] ?? provider} stopped working, and a workflow that is on needs it: reconnect it in `,
          links: [{ href: `/clients/${clientId}/settings/connections`, text: "Connections" }],
          then: ".",
        });
      }
      continue;
    }
    const ids = [...new Set(mine.flatMap((r) => (r.workflow_id === null ? [] : [r.workflow_id])))].sort(
      (a, b) => (position.get(a) ?? Infinity) - (position.get(b) ?? Infinity) || a - b,
    );
    const words = REASONS[reason] ?? { text: () => "Something needs a look: ", path: "/runs", then: ". Open the run log." };
    lines.push({
      key: reason,
      text: words.text(ids.length),
      links: ids.map((id) => ({ href: `${base}/${id}${words.path}`, text: nameOf.get(id) ?? `Workflow ${id}` })),
      then: words.then,
    });
  }
  return lines;
}

/** 95-1 review M5: a line for each workflow that is on but still needs setup (the list's own needs), linked to it. Display only: the
 *  Needs attention rule and Agency HQ's flag read the same as before. */
export function needsLines(rows: { id: number; name: string; enabled: boolean; needs: string[] }[], clientId: number): ProblemLine[] {
  return rows
    .filter((row) => row.enabled && row.needs.length > 0)
    .map((row) => ({
      key: `needs:${row.id}`,
      text: "",
      links: [{ href: `/clients/${clientId}/workflows/${row.id}`, text: row.name }],
      then: ` is on, but still needs ${row.needs.length === 1 ? "this" : `${row.needs.length} things`}: ${row.needs.join("; ")}.`,
    }));
}
