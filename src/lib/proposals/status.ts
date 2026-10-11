// The one-line status of a deal's proposal on the deal page (spec §3).
import { PLAN_KEYS, type PlanKey } from "./offer";

export type ProposalSummary = {
  versions: { version: number; sent_at: string; valid_until: string }[];
  visit_count: number;
  link_expires_at: string | null;
  link_revoked_at: string | null;
};

// "Oct 9": the send time on the client's calendar, and the valid-until day as stored.
const monthDay = (timeZone: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone });
export const versionDays = (v: { sent_at: string; valid_until: string }, timeZone: string): { sent: string; until: string } => ({
  sent: monthDay(timeZone).format(new Date(v.sent_at)),
  until: monthDay("UTC").format(new Date(`${v.valid_until}T00:00:00Z`)),
});

// What the editor says after a send. `earlier` is the link as it stood before this send: null on the first send (its new link is shown once,
// below this line), "on" when the prospect's link now shows this version, "off" when it was turned off and stays off.
export const sentMessage = (version: number, earlier: "on" | "off" | null): string =>
  earlier === "on"
    ? `The link you already shared now shows version ${version}.`
    : earlier === "off"
      ? `Sent version ${version}. The prospect cannot open it until you make a new link.`
      : `Sent version ${version}.`;

export function proposalStatus(p: ProposalSummary | null, timeZone: string, now: Date): string {
  if (!p) return "No proposal yet.";
  const latest = p.versions.reduce<ProposalSummary["versions"][number] | null>((top, v) => (top && top.version > v.version ? top : v), null);
  if (!latest) return "Draft, not sent yet.";
  const visits = p.visit_count === 0 ? "not opened yet" : `opened ${p.visit_count} ${p.visit_count === 1 ? "time" : "times"}`;
  const link = p.link_revoked_at ? "; link turned off" : p.link_expires_at && Date.parse(p.link_expires_at) <= now.getTime() ? "; link expired" : "";
  const { sent, until } = versionDays(latest, timeZone);
  return `Sent v${latest.version} ${sent}, valid until ${until}; ${visits}${link}`;
}

// The plans a sent proposal can be accepted on, in the order the deal page offers them (PL13): Option A's plan from the latest sent version,
// which is what the prospect was shown (the draft may have changed since), then Starter (Option B). `option_a` is that version's stored
// Option A key. When the latest version names none of the three plans (a send without options, a snapshot that does not read), or
// nothing was sent, only Starter is offered.
export function acceptPlanKeys(versions: { version: number; option_a: string | null }[]): PlanKey[] {
  const latest = versions.reduce<(typeof versions)[number] | null>((top, v) => (top && top.version > v.version ? top : v), null);
  const a = PLAN_KEYS.find((key) => key === latest?.option_a);
  return a && a !== "starter" ? [a, "starter"] : ["starter"];
}
