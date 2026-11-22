// Phase 3 Task 49 (spec §5.7 rule 1; task-49-carries.md carry 3): a site's robots.txt read as RFC 9309 says, before the monitor (Task 50)
// fetches any page of it. A 4xx means no rules; a 5xx, and any status that is neither 2xx nor 4xx, means complete disallow; the longest
// matching rule wins (an allow on a tie); our agent's group beats "*". Pure; no I/O.

export type RobotsVerdict = { allowed: boolean; crawlDelaySec: number | null };
type Group = { agents: string[]; rules: { allow: boolean; pattern: string }[]; delay: number | null };

const MAX_BODY = 512_000; // RFC 9309 §2.5: at least 500 KiB is read; the rest is ignored

/** Whether `path` (the URL's path and query) may be fetched by `agent`, and the Crawl-delay in seconds of the group that applies. */
export function robotsVerdict(httpStatus: number, body: string, path: string, agent: string): RobotsVerdict {
  if (httpStatus >= 400 && httpStatus < 500) return { allowed: true, crawlDelaySec: null }; // §2.3.1.3: unavailable, so no rules
  if (httpStatus < 200 || httpStatus >= 300) return { allowed: false, crawlDelaySec: null }; // §2.3.1.4: unreachable, so complete disallow
  const groups = parse(body.slice(0, MAX_BODY));
  // the product token: the agent string's leading letters, "-" and "_" ("ExampleGrantMonitor (+https://…)" is "examplegrantmonitor")
  const token = /^[A-Za-z_-]+/.exec(agent.trim())?.[0].toLowerCase();
  const ours = token ? groups.filter((g) => g.agents.includes(token)) : [];
  const apply = ours.length > 0 ? ours : groups.filter((g) => g.agents.includes("*"));
  let best: { allow: boolean; length: number } | null = null;
  for (const rule of apply.flatMap((g) => g.rules)) {
    if (!matches(rule.pattern, path)) continue;
    if (!best || rule.pattern.length > best.length || (rule.pattern.length === best.length && rule.allow)) {
      best = { allow: rule.allow, length: rule.pattern.length };
    }
  }
  const delays = apply.flatMap((g) => (g.delay === null ? [] : [g.delay]));
  return { allowed: best?.allow ?? true, crawlDelaySec: delays.length > 0 ? Math.max(...delays) : null };
}

// Groups of rules, each under one or more user-agent lines in a row (two groups naming one agent are merged by robotsVerdict). Rules before
// the first user-agent line belong to no group; Sitemap and unknown lines are skipped.
function parse(body: string): Group[] {
  const groups: Group[] = [];
  let group: Group | null = null;
  let agentLines = false; // the last rule line was a user-agent line, so the next one joins its group
  for (const raw of body.replace(/^﻿/, "").split(/\r\n|\r|\n/)) {
    const line = raw.replace(/#.*/, "");
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (!group || !agentLines) groups.push((group = { agents: [], rules: [], delay: null }));
      group.agents.push(value.toLowerCase());
      agentLines = true;
    } else if (key === "allow" || key === "disallow" || key === "crawl-delay") {
      agentLines = false;
      if (!group) continue;
      if (key === "crawl-delay") {
        const seconds = Number(value);
        if (value !== "" && Number.isFinite(seconds) && seconds >= 0) group.delay = Math.max(group.delay ?? 0, seconds);
      } else if (value !== "") group.rules.push({ allow: key === "allow", pattern: value }); // an empty rule allows everything: none
    }
  }
  return groups;
}

// A rule's path pattern against the path, from its start: "*" is any run of characters and a final "$" ends the path. A pattern without "$"
// matches a prefix, which is the pattern plus "*" matching the whole path. The two-pointer walk takes at most pattern x path steps whatever the
// site wrote (a regex of many ".*" can take exponential time on a hostile file).
// shortcut: no percent-encoding normalization (RFC 9309 §2.2.2); add it if a watched site's rules use %-escapes.
function matches(rule: string, path: string): boolean {
  const p = rule.endsWith("$") ? rule.slice(0, -1) : `${rule}*`;
  let i = 0;
  let j = 0;
  let star = -1;
  let mark = 0;
  while (j < path.length) {
    if (p[i] === "*") {
      star = i++;
      mark = j;
    } else if (i < p.length && p[i] === path[j]) {
      i++;
      j++;
    } else if (star >= 0) {
      i = star + 1;
      j = ++mark;
    } else return false;
  }
  while (p[i] === "*") i++;
  return i === p.length;
}
