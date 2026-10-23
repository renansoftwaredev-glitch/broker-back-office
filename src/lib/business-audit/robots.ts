// robots.txt as RFC 9309 reads it (https://www.rfc-editor.org/rfc/rfc9309.html, read 2026-10-22). Pure.
// - The group whose user-agent is our product token (in any case, merged when there are several), else the "*" groups; none: no rules.
// - The longest matching rule wins and Allow wins a tie; "*" matches any characters and a final "$" anchors the end.
// - 4xx: no rules. 5xx or no answer: everything is closed (§2.3.1.3, §2.3.1.4). A 429 asks us to wait, so it is read as a 5xx, as Google
//   reads it (review N5). At most 500 KiB is parsed (§2.5).
// - "not a form of access authorization" (§1): it is what we obey, not a licence.
// ponytail: paths are matched as written, without RFC 3986 percent-encoding normalisation. Upgrade: decode unreserved octets in both first.
import { BOT_TOKEN, ROBOTS_MAX_BYTES } from "./thresholds";

type Rule = { allow: boolean; path: string };
type Group = { agents: string[]; rules: Rule[]; crawlDelay: number | null };
export type RobotsRules = { all: "allow" | "disallow" | null; groups: Group[]; sitemaps: string[] };

export function parseRobots(text: string): RobotsRules {
  const groups: Group[] = [];
  const sitemaps: string[] = [];
  let group: Group | null = null;
  let inAgents = false; // the previous record was a user-agent line, so another one joins the same group
  for (const raw of Buffer.from(text, "utf8").subarray(0, ROBOTS_MAX_BYTES).toString("utf8").split(/\r\n|\r|\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (field === "user-agent") {
      if (!inAgents || !group) groups.push((group = { agents: [], rules: [], crawlDelay: null }));
      group.agents.push(value.toLowerCase().split(/[\s/]/)[0] ?? "");
      inAgents = true;
      continue;
    }
    if (field === "sitemap") {
      if (value) sitemaps.push(value);
      continue;
    }
    inAgents = false;
    if (!group) continue; // a rule before any user-agent line belongs to no group
    if ((field === "allow" || field === "disallow") && value) group.rules.push({ allow: field === "allow", path: value });
    if (field === "crawl-delay" && /^\d+(\.\d+)?$/.test(value)) group.crawlDelay = Number(value);
  }
  return { all: null, groups, sitemaps };
}

export function robotsFrom(status: number | null, body: string | null): RobotsRules {
  if (status !== null && status >= 400 && status < 500 && status !== 429) return { all: "allow", groups: [], sitemaps: [] };
  if (status === null || status >= 500 || status === 429 || body === null) return { all: "disallow", groups: [], sitemaps: [] };
  return parseRobots(body);
}

const groupsFor = (rules: RobotsRules, token: string): Group[] => {
  const own = rules.groups.filter((g) => g.agents.includes(token.toLowerCase()));
  return own.length > 0 ? own : rules.groups.filter((g) => g.agents.includes("*"));
};

const patterns = new Map<string, RegExp>();
function matches(pattern: string, path: string): boolean {
  let re = patterns.get(pattern);
  if (!re) {
    const anchored = pattern.endsWith("$");
    const body = (anchored ? pattern.slice(0, -1) : pattern).split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
    patterns.set(pattern, (re = new RegExp(`^${body}${anchored ? "$" : ""}`)));
  }
  return re.test(path);
}

export function isAllowed(rules: RobotsRules, path: string, token = BOT_TOKEN): boolean {
  if (rules.all) return rules.all === "allow";
  let best: Rule | null = null;
  for (const rule of groupsFor(rules, token).flatMap((g) => g.rules)) {
    if (!matches(rule.path, path)) continue;
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule;
  }
  return best?.allow ?? true;
}

export function crawlDelayMs(rules: RobotsRules, token = BOT_TOKEN): number {
  const delays = groupsFor(rules, token).flatMap((g) => (g.crawlDelay === null ? [] : [g.crawlDelay]));
  return delays.length > 0 ? Math.round(Math.max(...delays) * 1000) : 0;
}
