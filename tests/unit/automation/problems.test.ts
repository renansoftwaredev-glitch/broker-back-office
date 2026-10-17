import { describe, expect, it } from "vitest";
import { problemLines, type ProblemRow } from "@/lib/automation/problems";

const workflows = [
  { id: 7, name: "Lead follow-up" },
  { id: 8, name: "Missed call text" },
  { id: 9, name: "Monday report" },
];
const row = (reason: string, workflow_id: number | null, problems = 1, provider: string | null = null): ProblemRow => ({ workflow_id, reason, problems, provider });
// A line as the banner reads it: the words, each link as [text](href), the words after.
const read = (rows: ProblemRow[]) =>
  problemLines(rows, workflows, 3).map((line) => `${line.text}${line.links.map((link) => `[${link.text}](${link.href})`).join(", ")}${line.then}`);

describe("problemLines", () => {
  it("names nothing when nothing is wrong", () => expect(problemLines([], workflows, 3)).toEqual([]));

  it("failed runs: the workflows, each linked to its failed runs, and what to do", () => {
    expect(read([row("failed", 8, 2), row("failed", 7, 1)])).toEqual([
      "2 workflows have failed runs: [Lead follow-up](/clients/3/workflows/7/runs?status=failed), [Missed call text](/clients/3/workflows/8/runs?status=failed). Retry, skip or remove them in the run log.",
    ]);
    expect(read([row("failed", 7, 4)])[0]).toMatch(/^1 workflow has failed runs: \[Lead follow-up\]/);
  });

  it("every reason HQ counts gets its own line, in a fixed order, with where to act", () => {
    const lines = read([
      row("set_aside", 7, 2),
      row("stalled", 8),
      row("schedule", 9),
      row("connection", null, 1, "twilio"),
      row("refused", 7, 3),
      row("paused", 8),
      row("failed", 7),
    ]);
    expect(lines).toEqual([
      "1 workflow has failed runs: [Lead follow-up](/clients/3/workflows/7/runs?status=failed). Retry, skip or remove them in the run log.",
      "Runs a loop guard paused because the workflow kept starting itself or looping: [Missed call text](/clients/3/workflows/8/runs?status=paused). Remove them in the run log, then change the step that loops.",
      "New runs refused in the last 24 hours because one contact already started 10 that day: [Lead follow-up](/clients/3/workflows/7). Check what starts the workflow.",
      "Twilio stopped working, and a workflow that is on needs it: reconnect it in [Connections](/clients/3/settings/connections).",
      "A schedule stopped: [Monday report](/clients/3/workflows/9). An owner or admin can switch the workflow off and on to start it again.",
      "Runs stuck on a step that keeps failing: [Missed call text](/clients/3/workflows/8/runs?status=active). Remove them in the run log and contact support.",
      "Events in the last 24 hours that could not start a workflow: [Lead follow-up](/clients/3/workflows/7/runs#set-aside). The run log lists them; contact support if it keeps happening.",
    ]);
  });

  it("one line per broken connection, in words, a provider without words as stored", () => {
    expect(read([row("connection", null, 1, "resend"), row("connection", null, 1, "google"), row("connection", null, 1, "acme")])).toEqual([
      "acme stopped working, and a workflow that is on needs it: reconnect it in [Connections](/clients/3/settings/connections).",
      "Google stopped working, and a workflow that is on needs it: reconnect it in [Connections](/clients/3/settings/connections).",
      "Resend stopped working, and a workflow that is on needs it: reconnect it in [Connections](/clients/3/settings/connections).",
    ]);
  });

  it("a workflow is named once per line, in the order the list shows them", () => {
    expect(read([row("stalled", 9), row("stalled", 7), row("stalled", 9)])).toEqual([
      "Runs stuck on a step that keeps failing: [Lead follow-up](/clients/3/workflows/7/runs?status=active), [Monday report](/clients/3/workflows/9/runs?status=active). Remove them in the run log and contact support.",
    ]);
  });

  it("a reason this page does not know still shows, so the flag is never left unexplained", () => {
    expect(read([row("something_new", 7)])).toEqual(["Something needs a look: [Lead follow-up](/clients/3/workflows/7/runs). Open the run log."]);
  });

  it("a workflow the list does not have is still linked, by number", () => {
    expect(read([row("failed", 42)])[0]).toContain("[Workflow 42](/clients/3/workflows/42/runs?status=failed)");
  });
});

// 95-1 review M5: a workflow that is on but still needs setup gets its own line in the banner, linked to the workflow (display only; the
// Needs attention rule and HQ's flag are unchanged).
describe("needsLines", async () => {
  const { needsLines } = await import("@/lib/automation/problems");
  const line = (enabled: boolean, needs: string[], id = 7, name = "Speed to lead") => ({ id, name, enabled, needs });
  const read2 = (rows: Parameters<typeof needsLines>[0]) => needsLines(rows, 3).map((l) => `${l.text}${l.links.map((k) => `[${k.text}](${k.href})`).join(", ")}${l.then}`);
  it("names each workflow that is on and still needs something, with what it needs", () => {
    expect(read2([line(true, ["Set up texting for this client (email goes until then)"])])).toEqual([
      "[Speed to lead](/clients/3/workflows/7) is on, but still needs this: Set up texting for this client (email goes until then).",
    ]);
    expect(read2([line(true, ["Choose an email sender in the sending settings", "Add a webhook for this client first"], 8, "Missed call text")])).toEqual([
      "[Missed call text](/clients/3/workflows/8) is on, but still needs 2 things: Choose an email sender in the sending settings; Add a webhook for this client first.",
    ]);
  });
  it("says nothing of a workflow that is off or needs nothing", () => {
    expect(needsLines([line(false, ["Connect a calendar"]), line(true, [])], 3)).toEqual([]);
  });
});
