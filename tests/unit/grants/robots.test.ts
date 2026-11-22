import { describe, expect, it } from "vitest";
import { robotsVerdict } from "@/lib/grants/discovery/robots";

// Phase 3 Task 49 (spec §5.7 rule 1; task-49-carries.md carry 3): a site's robots.txt read as RFC 9309 says. A 4xx means no rules; a 5xx (and
// anything that is neither 2xx nor 4xx) means complete disallow; the longest match wins, an allow on a tie; our agent's group beats "*".
// Fix round 1 (ruling T49-c): a 429 disallows as a 5xx does; a group's User-agent is cut to its product token; rules and paths are compared
// with their percent-encoding normalized.
const AGENT = "ExampleGrantMonitor";
const allowed = (status: number, body: string, path: string, agent = AGENT) => robotsVerdict(status, body, path, agent).allowed;

describe("robotsVerdict", () => {
  it("a 4xx means no rules: every path is allowed", () => {
    for (const status of [400, 401, 403, 404, 410]) {
      expect(robotsVerdict(status, "User-agent: *\nDisallow: /", "/grants/x", AGENT), String(status)).toEqual({ allowed: true, crawlDelaySec: null });
    }
  });

  it("a 5xx means complete disallow, whatever the body says", () => {
    for (const status of [500, 502, 503]) {
      expect(robotsVerdict(status, "User-agent: *\nAllow: /", "/", AGENT), String(status)).toEqual({ allowed: false, crawlDelaySec: null });
    }
    expect(allowed(503, "", "/grants/x")).toBe(false);
  });

  it("a 429 means complete disallow, as a 5xx: the site asked us to back off", () => {
    expect(robotsVerdict(429, "User-agent: *\nAllow: /", "/grants/x", AGENT)).toEqual({ allowed: false, crawlDelaySec: null });
  });

  it("a status that is neither 2xx nor 4xx (a redirect left unfollowed, none at all) disallows", () => {
    expect(allowed(301, "", "/a")).toBe(false);
    expect(allowed(0, "", "/a")).toBe(false);
  });

  it("Disallow: /grants/ blocks /grants/x for our agent and for *", () => {
    expect(allowed(200, "User-agent: *\nDisallow: /grants/\n", "/grants/x")).toBe(false);
    expect(allowed(200, `User-agent: ${AGENT}\nDisallow: /grants/\n`, "/grants/x")).toBe(false);
    expect(allowed(200, "User-agent: *\nDisallow: /grants/\n", "/about")).toBe(true);
    expect(allowed(200, "User-agent: *\nDisallow: /grants/\n", "/grants")).toBe(true); // "/grants" does not start with "/grants/"
  });

  it("our agent's group beats *, matched without regard to case, by the agent string's product token", () => {
    const body = "User-agent: *\nDisallow: /\n\nUser-agent: examplegrantmonitor\nAllow: /\nDisallow: /private/\n";
    expect(allowed(200, body, "/grants/x")).toBe(true);
    expect(allowed(200, body, "/private/a")).toBe(false);
    expect(allowed(200, body, "/grants/x", `${AGENT} (+https://agency.example.com/monitor)`)).toBe(true);
    expect(allowed(200, body, "/grants/x", "SomeOtherBot")).toBe(false);
  });

  it("a group's User-agent value is cut to its product token, so a version or comment after it still names us", () => {
    expect(allowed(200, `User-agent: ${AGENT}/1.0\nDisallow: /\n`, "/grants/x")).toBe(false);
    expect(allowed(200, `User-agent: ${AGENT} (monitor)\nDisallow: /\n\nUser-agent: *\nAllow: /\n`, "/grants/x")).toBe(false);
    expect(allowed(200, "User-agent: ExampleGrantMonitorPlus\nDisallow: /\n", "/grants/x")).toBe(true); // a longer name is another bot
  });

  it("compares rules and paths with their percent-encoding normalized (RFC 9309 §2.2.2)", () => {
    expect(allowed(200, "User-agent: *\nDisallow: /ayuda/información\n", "/ayuda/informaci%C3%B3n")).toBe(false); // a raw UTF-8 rule
    expect(allowed(200, "User-agent: *\nDisallow: /a%c3%b3\n", "/a%C3%B3/x")).toBe(false); // a lower-case hex rule
    expect(allowed(200, "User-agent: *\nDisallow: /a%C3%B3\n", "/aó")).toBe(false); // a raw path
    expect(allowed(200, "User-agent: *\nDisallow: /a%C3%B3\n", "/ab")).toBe(true);
  });

  it("a longer match wins, and an allow wins a tie", () => {
    const body = "User-agent: *\nDisallow: /grants/\nAllow: /grants/open/\n";
    expect(allowed(200, body, "/grants/open/x")).toBe(true);
    expect(allowed(200, body, "/grants/closed")).toBe(false);
    expect(allowed(200, "User-agent: *\nAllow: /grants/\nDisallow: /grants/open/\n", "/grants/open/x")).toBe(false);
    expect(allowed(200, "User-agent: *\nDisallow: /a\nAllow: /a\n", "/a")).toBe(true);
  });

  it("reads * and $ in a path pattern", () => {
    const body = "User-agent: *\nDisallow: /*.pdf$\nDisallow: /files/*/old\n";
    expect(allowed(200, body, "/docs/guide.pdf")).toBe(false);
    expect(allowed(200, body, "/docs/guide.pdf?x=1")).toBe(true);
    expect(allowed(200, body, "/files/2024/old/a")).toBe(false);
    expect(allowed(200, body, "/files/old")).toBe(true);
  });

  it("an empty Disallow allows everything; comments, blank lines and unknown lines are ignored", () => {
    expect(allowed(200, "User-agent: *\nDisallow:\n", "/grants/x")).toBe(true);
    expect(allowed(200, "# rules\n\nUser-agent: * # everyone\nSitemap: https://x.gov/s.xml\nDisallow: /grants/ # no\n", "/grants/x")).toBe(false);
    expect(allowed(200, "", "/grants/x")).toBe(true);
    expect(allowed(200, String.fromCharCode(0xfeff) + "User-agent: *\r\nDisallow: /grants/\r\n", "/grants/x")).toBe(false); // a byte order mark and CRLF lines
  });

  it("several user-agent lines share one group, and two groups for one agent merge", () => {
    expect(allowed(200, `User-agent: OtherBot\nUser-agent: ${AGENT}\nDisallow: /a/\n`, "/a/1")).toBe(false);
    const merged = `User-agent: ${AGENT}\nDisallow: /a/\n\nUser-agent: *\nDisallow: /\n\nUser-agent: ${AGENT}\nDisallow: /b/\n`;
    expect(allowed(200, merged, "/b/1")).toBe(false);
    expect(allowed(200, merged, "/c/1")).toBe(true);
  });

  it("rules before any user-agent line belong to no group", () => {
    expect(allowed(200, "Disallow: /\nUser-agent: *\nAllow: /x\n", "/grants/x")).toBe(true);
  });

  it("Crawl-delay: 30 gives 30, from the group that applies", () => {
    expect(robotsVerdict(200, "User-agent: *\nCrawl-delay: 30\n", "/", AGENT)).toEqual({ allowed: true, crawlDelaySec: 30 });
    expect(robotsVerdict(200, `User-agent: *\nCrawl-delay: 5\n\nUser-agent: ${AGENT}\nCrawl-delay: 30\n`, "/", AGENT).crawlDelaySec).toBe(30);
    expect(robotsVerdict(200, `User-agent: ${AGENT}\nCrawl-delay: 30\n\nUser-agent: *\nCrawl-delay: 99\n`, "/", AGENT).crawlDelaySec).toBe(30);
    expect(robotsVerdict(200, "User-agent: *\nCrawl-delay: 2.5\n", "/", AGENT).crawlDelaySec).toBe(2.5);
    expect(robotsVerdict(200, "User-agent: *\nCrawl-delay: soon\n", "/", AGENT).crawlDelaySec).toBeNull();
    expect(robotsVerdict(200, "User-agent: *\nDisallow:\n", "/", AGENT).crawlDelaySec).toBeNull();
  });
});
