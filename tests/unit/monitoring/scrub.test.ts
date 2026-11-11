import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { browserReport } from "@/lib/monitoring/browser-report";
import { errorShape, scrubRoute, scrubStack, serverReport } from "@/lib/monitoring/scrub";

// Task 89 (EN178): error capture keeps codes and stack frames only. No message, request body, header or query value; no email address,
// link token or number in a path.

const TOKEN = "A".repeat(43);
const SECRET_MESSAGE = "duplicate key (email)=(ann@example.test) for 555-12-3456";

function thrown(): Error {
  const error = new TypeError(SECRET_MESSAGE);
  error.stack = [
    `TypeError: ${SECRET_MESSAGE}`,
    "    at Object.load (webpack-internal:///(rsc)/./src/lib/data/load.ts:12:5)",
    `    at https://app.example.test/d/${TOKEN}?email=ann%40example.test#frag:1:44`,
    "    at render (https://app.example.test/_next/static/chunks/app.js?dpl=abc:3:9)",
    "load@https://app.example.test/clients/123/contacts/456:7:1",
    "    at ann@example.test",
    "  at least one more line of the message: ann's line",
    "  more message text that is not a frame",
  ].join("\n");
  return Object.assign(error, { code: "PGRST116", digest: "2747361948" });
}

describe("scrubRoute", () => {
  test("no query or fragment, numbers and tokens as placeholders", () => {
    expect(scrubRoute("/clients/12/contacts/345?q=ann@example.test#top")).toBe("/clients/[id]/contacts/[id]");
    expect(scrubRoute(`/d/${TOKEN}`)).toBe("/d/[token]");
    expect(scrubRoute(`/u/12.${TOKEN}`)).toBe("/u/[token]");
    expect(scrubRoute("/clients/[clientId]/settings")).toBe("/clients/[clientId]/settings"); // a route pattern stays as it is
    expect(scrubRoute("")).toBe("/");
    expect(scrubRoute("/x".repeat(300)).length).toBeLessThanOrEqual(200);
  });
});

describe("scrubStack", () => {
  test("frames only: no message, query, origin, number in a path, token or email address", () => {
    const stack = scrubStack(thrown().stack)!;
    expect(stack).not.toContain("ann");
    expect(stack).not.toContain("555-12");
    expect(stack).not.toContain("duplicate key");
    expect(stack).not.toContain(TOKEN);
    expect(stack).not.toContain("app.example.test");
    expect(stack).not.toContain("?");
    expect(stack).not.toContain("not a frame");
    expect(stack.split("\n")).toEqual([
      "at Object.load (webpack-internal:///(rsc)/./src/lib/data/load.ts:12:5)",
      "at /d/[token]",
      "at render (/_next/static/chunks/app.js)",
      "load@/clients/[id]/contacts/[id]:7:1",
    ]); // review M7: a line that only starts with "at" (a message line, an address) has no frame shape and is dropped
  });

  test("bounded: at most 20 frames of 300 characters", () => {
    const long = Array.from({ length: 50 }, (_, i) => `    at f${i} (/src/${"x".repeat(400)}.ts:1:1)`).join("\n");
    const stack = scrubStack(long)!;
    expect(stack.split("\n")).toHaveLength(20);
    expect(Math.max(...stack.split("\n").map((line) => line.length))).toBeLessThanOrEqual(300);
  });

  test("nothing to keep: null", () => {
    expect(scrubStack(undefined)).toBeNull();
    expect(scrubStack("Error: only a message")).toBeNull();
  });
});

describe("serverReport (instrumentation onRequestError)", () => {
  test("the route pattern, the class name, the code and the digest; never the request or the message", () => {
    const report = serverReport(thrown(), { routePath: "/clients/[clientId]/contacts", routeType: "render" });
    expect(report).toMatchObject({ source: "server", kind: "render", route: "/clients/[clientId]/contacts", name: "TypeError", code: "PGRST116", digest: "2747361948" });
    expect(JSON.stringify(report)).not.toMatch(/ann|555-12|duplicate/);
  });

  test("a thrown value that is not an Error, odd names and codes", () => {
    expect(serverReport("ann@example.test", { routePath: "/x", routeType: "action" })).toEqual({
      source: "server", kind: "action", route: "/x", name: "Error", code: null, digest: null, stack: null,
    });
    const odd = Object.assign(new Error("x"), { name: "Bad name!", code: "has spaces" });
    expect(serverReport(odd, { routePath: "/x", routeType: "nonsense type" })).toMatchObject({ kind: "render", name: "Error", code: null });
  });
});

// Task QF-4 (QA-2 P7, SC10): the browser half (instrumentation-client.ts, on every page) loads browser.ts and scrub.ts, so neither brings
// zod (31 KB gzipped, and its start-up eval check, which Firefox logs against the policy). The report's schema lives in a server-only file
// that only POST /api/errors imports.
test("the browser's reporter brings no zod; the report's schema is server-only and only the errors route loads it", () => {
  for (const file of ["src/instrumentation-client.ts", "src/lib/monitoring/browser.ts", "src/lib/monitoring/scrub.ts"]) {
    expect(readFileSync(file, "utf8"), file).not.toMatch(/^import .*(?:"zod"|browser-report)/m);
  }
  expect(readFileSync("src/lib/monitoring/browser-report.ts", "utf8")).toMatch(/^import "server-only";$/m);
  expect(readFileSync("src/app/api/errors/route.ts", "utf8")).toContain('import { browserReport } from "@/lib/monitoring/browser-report";');
});

describe("browserReport (POST /api/errors)", () => {
  test("cleans what the browser sent and keeps no message", () => {
    const error = thrown();
    const report = browserReport({ route: `/clients/9/contacts?email=ann@example.test`, name: "TypeError", stack: error.stack, message: SECRET_MESSAGE });
    expect(report).toMatchObject({ source: "browser", kind: "browser", route: "/clients/[id]/contacts", name: "TypeError", code: null });
    expect(JSON.stringify(report)).not.toMatch(/ann|555-12|duplicate/);
  });

  test("refuses what is not a report", () => {
    expect(browserReport(null)).toBeNull();
    expect(browserReport({ route: 5 })).toBeNull();
    expect(browserReport({ route: "/x", name: "E", stack: "s".repeat(20_000) })).toBeNull();
  });
});

// Task C158 (C153): a browser TypeError reached HQ Health as a bare "TypeError" (no message is kept). Its shape becomes the code, from fixed
// patterns of the browser's own words that name code, never a value; anything else stays null. An error thrown by a browser extension's
// code says so.
describe("errorShape (the code a browser error report carries)", () => {
  const typeError = (message: string, frame = "    at a (/_next/static/chunks/app.js:1:200)") =>
    Object.assign(new TypeError(message), { stack: `TypeError: ${message}
${frame}` });
  // the page's own element and node types (the unit tests run in Node.js, which has none): a property they define is code
  beforeAll(() => {
    vi.stubGlobal("Node", class { get textContent() { return ""; } });
    vi.stubGlobal("Element", class { focus() {} });
  });
  afterAll(() => vi.unstubAllGlobals());

  test.each([
    ["Failed to fetch", "network"], // Chrome
    ["Load failed", "network"], // Safari
    ["NetworkError when attempting to fetch resource.", "network"], // Firefox
    ["Cannot read properties of null (reading 'focus')", "read.null.focus"],
    ["Cannot read properties of undefined (reading 'length')", "read.undefined.length"],
    ["Cannot set properties of null (setting 'textContent')", "set.null.textContent"],
    ["response.json is not a function", "not_a_function.json"],
    // fix round 1 (review I1): a name the platform does not define may be a value (obj[key], key from data), so it is left out
    ["router.refresh is not a function", "not_a_function"],
    ["Cannot read properties of undefined (reading 'Renan')", "read.undefined"],
    [`Cannot read properties of null (reading 'deadbeef${"0123abcd".repeat(3)}')`, "read.null"],
    ["Cannot set properties of null (setting 'Renan')", "set.null"],
    ["Renan is not a function", "not_a_function"],
    ["null is not an object (evaluating 'a.b')", "read.null"],
    ["undefined is not an object (evaluating 'x.y')", "read.undefined"],
    [`Cannot read properties of null (reading '${"p".repeat(60)}')`, "read.null"],
  ])("%s → %s", (message, code) => {
    const shape = errorShape(typeError(message));
    expect(shape).toBe(code);
    expect(shape).toMatch(/^[A-Za-z0-9_.-]{1,64}$/); // what browserReport keeps as a code
  });

  test("any other message is no code, so nothing of it is kept", () => {
    expect(errorShape(thrown())).toBeNull();
    expect(errorShape(typeError("Cannot read properties of null (reading 'ann@example.test')"))).toBe("read.null");
    expect(errorShape(typeError("ann@example.test is not a function"))).toBeNull();
    expect(errorShape("Failed to fetch")).toBeNull(); // not an Error
    expect(errorShape(null)).toBeNull();
  });

  test("code of a browser extension is named as such, whatever it threw", () => {
    expect(errorShape(typeError("Cannot read properties of null (reading 'x')", `    at f (chrome-extension://${"a".repeat(32)}/content.js:1:2)`))).toBe("extension");
    expect(errorShape(typeError("anything at all", "f@moz-extension://1234/inject.js:3:4"))).toBe("extension");
    expect(errorShape(typeError("anything at all", "f@safari-web-extension://1234/inject.js:3:4"))).toBe("extension");
  });

  // Task C174 (C173, C153): code run in the page by something else (a script an extension or automation injects) has no frame of the app:
  // none in a /_next/ chunk and none at the page's own origin. It is "foreign", whatever it threw, and HQ Health leaves it out.
  test("an error with frames and none of them the app's is foreign", () => {
    const origin = "https://app.example.test";
    const injected = "    at eval (eval at evaluate (:370:30), <anonymous>:2:31)"; // C171's probe, as app_errors kept it
    expect(errorShape(typeError("Cannot read properties of null (reading 'x')", injected), origin)).toBe("foreign");
    expect(errorShape(typeError("anything at all", "    at run (https://cdn.other.example/widget.js:1:20)"), origin)).toBe("foreign");
    expect(errorShape(typeError("anything at all", "run@https://cdn.other.example/widget.js:1:20"), origin)).toBe("foreign");
    // the app's own: a /_next/ chunk (on any host: a preview's), or a script at the page's own origin (an inline one)
    expect(errorShape(typeError("Cannot read properties of null (reading 'x')", `${injected}\n    at f (https://preview.example/_next/static/chunks/app.js:1:2)`), origin)).toBe("read.null");
    expect(errorShape(typeError("Cannot read properties of null (reading 'x')", `    at f (${origin}/clients/7:12:3)`), origin)).toBe("read.null");
    expect(errorShape(typeError("Cannot read properties of null (reading 'x')", `    at f (${origin}.evil.example/x.js:1:2)`), origin)).toBe("foreign");
    // no frame at all: nothing to tell by, so its shape as before; no origin known (the server): only a /_next/ frame is the app's
    expect(errorShape(Object.assign(new TypeError("Cannot read properties of null (reading 'x')"), { stack: "TypeError: x" }), origin)).toBe("read.null");
    expect(errorShape(typeError("anything at all", `    at f (${origin}/clients/7:12:3)`), null)).toBe("foreign");
    // an extension's frame stays "extension"
    expect(errorShape(typeError("anything at all", `    at f (chrome-extension://${"a".repeat(32)}/content.js:1:2)`), origin)).toBe("extension");
  });
});
