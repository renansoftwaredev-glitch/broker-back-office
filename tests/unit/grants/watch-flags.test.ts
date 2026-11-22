import { describe, expect, it } from "vitest";
import { sha256Hex } from "@/lib/grants/research/split";
import { changeFlags, mainText, mainTextHash, monitorAgent, watchFingerprint } from "@/lib/grants/discovery/watch";

// Phase 3 Task 49 (spec §5.7 rules 3 to 5, §15.8; task-49-carries.md carries 2 and 4): a watched page's main text and its hash, the change
// flags a check raises, and the monitor's identity (off unless both settings are set). Pure; nothing here fetches a page. Fix round 1 (ruling
// T49-a): the earlier check is its stored fingerprint (hashes of the dates and amounts, the status words), never its text.
const URL = "https://www.city.example.gov/grants/small-business";
const page = (text: string, over: { finalUrl?: string; httpStatus?: number } = {}) => ({ text, finalUrl: over.finalUrl ?? URL, httpStatus: over.httpStatus ?? 200 });
const BEFORE = "Small business grant. Applications are accepted until March 31, 2027. Awards up to $25,000.";
// an earlier check as grant_watched_pages keeps it: the fingerprint of its text and where it ended
const prior = (text: string, finalUrl = URL) => ({ ...watchFingerprint(text), finalUrl });
const before = prior(BEFORE);

describe("mainText and mainTextHash", () => {
  it("hash the page's words: scripts, styles and markup changes do not change the hash", () => {
    const a = "<html><head><title>T</title><script>var t=1</script></head><body><p>Funds <b>open</b> now.</p></body></html>";
    const b = "<html><head><title>T</title><script>var t=2</script><style>p{}</style></head><body><div><p>Funds open now.</p></div></body></html>";
    expect(mainTextHash(a)).toBe(mainTextHash(b));
    expect(mainTextHash(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(mainTextHash(a)).not.toBe(mainTextHash(b.replace("open", "closed")));
  });

  it("read only the <main> element when the page has one, so the menu and footer do not count", () => {
    const html = (footer: string) => `<body><nav>Home | About</nav><MAIN class="x"><h1>Grant</h1><p>Up to &#36;5,000.</p></MAIN><footer>${footer}</footer></body>`;
    expect(mainText(html("Updated 2026"))).toBe("Grant\nUp to $5,000.");
    expect(mainTextHash(html("Updated 2026"))).toBe(mainTextHash(html("Updated 2027")));
    expect(mainText("<body><mainframe>a</mainframe><p>b</p></body>")).toBe("a\nb"); // <mainframe> is not <main>
  });
});

describe("watchFingerprint", () => {
  it("hashes the sorted, distinct, normalized dates and amounts; none found hashes the empty list", () => {
    const empty = sha256Hex("");
    expect(watchFingerprint("No dates or money here.")).toEqual({ datesHash: empty, amountsHash: empty, statusWords: [] });
    const a = watchFingerprint("Due March 5, 2027 or Jan. 2. Up to $5,000 or $ 1.5 million.");
    expect(a.datesHash).toBe(sha256Hex(["jan. 2", "march 5, 2027"].join("\n")));
    expect(a.amountsHash).toBe(sha256Hex(["$1.5million", "$5,000"].join("\n")));
    expect(watchFingerprint("$1.5 million, then $5,000, then $5,000 again; due jan. 2 or MARCH  5, 2027.")).toEqual(a); // order, repeats, case, spaces
  });

  it("lists the status words found, of the four, in their fixed order", () => {
    expect(watchFingerprint("Now  open. Funds exhausted soon? Applications CLOSED; enclosed forms.").statusWords).toEqual(["closed", "funds exhausted", "now open"]);
    expect(watchFingerprint("The program is paused.").statusWords).toEqual(["paused"]);
  });
});

describe("changeFlags", () => {
  it("an unchanged page gives none", () => {
    expect(changeFlags(before, page(BEFORE))).toEqual([]);
  });

  it('"funds exhausted", "closed", "paused" and "now open" each give status_word', () => {
    for (const words of ["Funds exhausted.", "Applications are CLOSED.", "The program is paused.", "Round 2 is now open!"]) {
      expect(changeFlags(before, page(`${BEFORE} ${words}`)), words).toEqual(["status_word"]);
    }
  });

  it("an old status word still on the page gives none; a new status word gives status_word", () => {
    const closed = `${BEFORE} The office is closed on holidays.`;
    expect(changeFlags(prior(closed), page(`${closed} Call us.`))).toEqual([]);
    expect(changeFlags(prior(closed), page(`${closed} Round 2 is paused.`))).toEqual(["status_word"]);
    expect(changeFlags(prior(`${closed} Paused.`), page(closed))).toEqual([]); // a word gone is no flag: a flag only moves a program down
  });

  it("a status word inside another word is no word", () => {
    expect(changeFlags(before, page(`${BEFORE} Forms are enclosed and disclosed.`))).toEqual([]);
  });

  it("a changed date gives date_changed", () => {
    expect(changeFlags(before, page(BEFORE.replace("March 31, 2027", "April 15, 2027")))).toEqual(["date_changed"]);
    expect(changeFlags(prior("Due 3/31/2027."), page("Due 4/15/2027."))).toEqual(["date_changed"]);
    expect(changeFlags(prior("Due 2027-03-31."), page("Due 2027-04-15."))).toEqual(["date_changed"]);
    expect(changeFlags(before, page(`${BEFORE} Webinar on Jan. 5.`))).toEqual(["date_changed"]); // a new date is a change
    expect(changeFlags(before, page(BEFORE.replace("March 31, 2027", "march  31, 2027")))).toEqual([]); // case and spacing are not
  });

  it("a changed dollar amount gives amount_changed", () => {
    expect(changeFlags(before, page(BEFORE.replace("$25,000", "$10,000")))).toEqual(["amount_changed"]);
    expect(changeFlags(prior("A $2 million fund."), page("A $1.5 million fund."))).toEqual(["amount_changed"]);
    expect(changeFlags(before, page(`${BEFORE} Awards up to $25,000.`))).toEqual([]); // the same amount again is not
  });

  it("a new final URL gives redirect", () => {
    expect(changeFlags(before, page(BEFORE, { finalUrl: "https://www.city.example.gov/programs/ended" }))).toEqual(["redirect"]);
  });

  it("404 gives not_found (and 410), and the error page's words raise nothing else", () => {
    expect(changeFlags(before, page("Page not found. Closed. $1 on May 1.", { httpStatus: 404 }))).toEqual(["not_found"]);
    expect(changeFlags(before, page("Gone", { httpStatus: 410 }))).toEqual(["not_found"]);
    expect(changeFlags(before, page("Gone", { httpStatus: 404, finalUrl: "https://www.city.example.gov/404" }))).toEqual(["redirect", "not_found"]);
  });

  it("several changes give several flags, in the list's order", () => {
    const after = page("Funds exhausted. Applications closed May 1, 2027. Awards up to $5,000.", { finalUrl: `${URL}?v=2` });
    expect(changeFlags(before, after)).toEqual(["status_word", "date_changed", "amount_changed", "redirect"]);
  });

  it("with no earlier check, only a status word on the page or a 404 flags (no date, amount or redirect to compare)", () => {
    expect(changeFlags(null, page(BEFORE))).toEqual([]);
    expect(changeFlags(null, page(`${BEFORE} Funds exhausted.`))).toEqual(["status_word"]);
    expect(changeFlags(null, page("Not here", { httpStatus: 404 }))).toEqual(["not_found"]);
  });

  it("a server error's page raises no content flag", () => {
    expect(changeFlags(before, page("Service unavailable. Closed for maintenance until June 1.", { httpStatus: 503 }))).toEqual([]);
  });
});

describe("monitorAgent", () => {
  it("is null with one variable unset or blank: the monitor is off", () => {
    expect(monitorAgent({})).toBeNull();
    expect(monitorAgent({ GRANT_MONITOR_AGENT_NAME: "ExampleGrantMonitor" })).toBeNull();
    expect(monitorAgent({ GRANT_MONITOR_CONTACT_URL: "https://agency.example.com/monitor" })).toBeNull();
    expect(monitorAgent({ GRANT_MONITOR_AGENT_NAME: " ", GRANT_MONITOR_CONTACT_URL: "https://agency.example.com/monitor" })).toBeNull();
  });

  it("names the monitor and where to reach its owner when both are set", () => {
    expect(monitorAgent({ GRANT_MONITOR_AGENT_NAME: " ExampleGrantMonitor ", GRANT_MONITOR_CONTACT_URL: "https://agency.example.com/monitor" }))
      .toBe("ExampleGrantMonitor (+https://agency.example.com/monitor)");
  });
});
