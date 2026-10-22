// Error capture with no personal data (engine Task 89, EN178): what an error report may hold. Never a message (it can quote a row or a
// person), a request body, a header or a query value: only a route (a pattern, numbers and tokens replaced), the error's class name, a
// plain code, Next's digest and stack frames with their origins, queries, numbers in paths, link tokens and email addresses taken out.
// Pure and browser-safe: the browser scrubs before it sends, the server scrubs what it receives again, and app_error_record a third time.
import { z } from "zod";

export type ErrorReport = {
  source: "server" | "browser";
  kind: string;
  route: string;
  name: string;
  code: string | null;
  digest: string | null;
  stack: string | null;
};

const NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const CODE = /^[A-Za-z0-9_.-]{1,64}$/;
const DIGEST = /^[A-Za-z0-9_-]{1,64}$/;
const KIND = /^[a-z_]{1,30}$/;
const MAX_FRAMES = 20;
const MAX_FRAME = 300;

// numbers and long tokens (a link's 43 characters, an unsubscribe link's "<id>.<token>") in a path, up to the next /, :, ) or space
const pathScrub = (text: string) =>
  text.replace(/\/[A-Za-z0-9_.-]{20,}(?=[/:)\s]|$)/g, "/[token]").replace(/\/[0-9]+(?=[/:)\s]|$)/g, "/[id]");

/** A page's path or a route pattern: no query or fragment, numbers as [id], tokens as [token], at most 200 characters. */
export function scrubRoute(path: string): string {
  const bare = (path.split(/[?#]/)[0] ?? "").replace(/\s/g, "");
  return pathScrub(bare).slice(0, 200) || "/";
}

// a frame's shape only (review M7): "at …:line:col" with or without the closing bracket, or "fn@url:line:col"
const framesOf = (stack: string): string[] =>
  stack
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^at\s.*:\d+:\d+\)?$/.test(line) || /^\S*@\S+:\d+:\d+$/.test(line));

/** The stack's frames only (V8's "at …" and Firefox's or Safari's "fn@url:line:col"), cleaned; null when none is left. */
export function scrubStack(stack: unknown): string | null {
  if (typeof stack !== "string") return null;
  const frames = framesOf(stack)
    .slice(0, MAX_FRAMES)
    .map((line) =>
      pathScrub(line.replace(/https?:\/\/[^/\s)]+/g, "").replace(/[?#][^\s)]*/g, ""))
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
        .slice(0, MAX_FRAME),
    );
  return frames.length ? frames.join("\n") : null;
}

const field = (value: unknown, key: string): unknown => (typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined);
const plain = (value: unknown, pattern: RegExp): string | null => (typeof value === "string" && pattern.test(value) ? value : null);

/** What onRequestError (instrumentation.ts) records: Next's route pattern and route type, never the request. */
export function serverReport(error: unknown, context: { routePath: string; routeType: string }): ErrorReport {
  return {
    source: "server",
    kind: plain(context.routeType, KIND) ?? "render",
    route: scrubRoute(context.routePath),
    name: (error instanceof Error && plain(error.name, NAME)) || "Error",
    code: plain(field(error, "code"), CODE),
    digest: plain(field(error, "digest"), DIGEST),
    stack: error instanceof Error ? scrubStack(error.stack) : null,
  };
}

const browserSchema = z.object({
  route: z.string().max(2000),
  name: z.string().max(200).optional(),
  code: z.string().max(200).optional(),
  digest: z.string().max(200).optional(),
  stack: z.string().max(8000).optional(),
});

/** What POST /api/errors records from a browser's report (anything else it sent is dropped); null when it is not a report. */
export function browserReport(body: unknown): ErrorReport | null {
  const parsed = browserSchema.safeParse(body);
  if (!parsed.success) return null;
  const { route, name, code, digest, stack } = parsed.data;
  return {
    source: "browser",
    kind: "browser",
    route: scrubRoute(route),
    name: plain(name, NAME) ?? "Error",
    code: plain(code, CODE),
    digest: plain(digest, DIGEST),
    stack: scrubStack(stack),
  };
}

// A browser error's shape as a code (Task C158, C153): a TypeError reached HQ Health as a bare name, as no message is kept. Only fixed
// patterns of the browser's own words become a code. The property or function named in them is kept only when the platform itself
// defines it (focus, length, then, json…): with obj[key] it is the key's value, which may be a person's name or a token (fix round 1, I1).
// Code of a browser extension (its frame's address) is "extension", whatever it threw. Task C174 (C173, C153): a stack with frames and none
// of them the app's (no /_next/ chunk, none at the page's own origin) is code something else ran in the page, a script an extension or
// automation injects, so "foreign", whatever it threw; HQ Health keeps both out of the app's errors (NOT_THE_APP). Anything else is null.
const PLATFORM = ["Object", "Function", "Array", "String", "Promise", "Response", "EventTarget", "Node", "Element", "HTMLElement"];
const builtIn = (name: string): boolean =>
  /^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(name) &&
  PLATFORM.some((type) => {
    const made = (globalThis as Record<string, unknown>)[type];
    return typeof made === "function" && name in made.prototype;
  });
const named = (code: string, name: string | undefined) => (name !== undefined && builtIn(name) ? `${code}.${name}` : code);
const SHAPES: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.)$/, () => "network"],
  [/^Cannot (read|set) properties of (null|undefined) \((?:reading|setting) '([\s\S]*)'\)$/, (m) => named(`${m[1]}.${m[2]}`, m[3])],
  [/^(null|undefined) is not an object \(evaluating '[\s\S]*'\)$/, (m) => `read.${m[1]}`],
  [/^(?:[A-Za-z_$][\w$]*\.)*([A-Za-z_][A-Za-z0-9_]{0,39}) is not a function$/, (m) => named("not_a_function", m[1])],
];
export const NOT_THE_APP = ["extension", "foreign"] as const;
const pageOrigin = () => (typeof location === "undefined" ? null : location.origin);
export function errorShape(error: unknown, origin: string | null = pageOrigin()): string | null {
  if (!(error instanceof Error)) return null;
  const top = scrubStack(error.stack)?.split("\n")[0] ?? "";
  if (/(chrome|moz|safari-web)-extension:/.test(top)) return "extension";
  const frames = typeof error.stack === "string" ? framesOf(error.stack) : [];
  if (frames.length > 0 && !frames.some((frame) => frame.includes("/_next/") || (origin !== null && frame.includes(`${origin}/`)))) return "foreign";
  for (const [pattern, code] of SHAPES) {
    const match = pattern.exec(error.message);
    if (match) return code(match);
  }
  return null;
}
