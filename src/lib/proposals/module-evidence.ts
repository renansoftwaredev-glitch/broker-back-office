import "server-only";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ModuleEntry } from "./modules";

// Server only (it reads files; "server-only" keeps it out of client bundles). Paths are relative to `root`, the repository root.
export const MANAGED_STACK_DOC = "docs/offers/starter/delivery-stack.md";
export const TESTED_PREFIX = "Tested: ";

// False for a missing path, a directory, and any path the file system refuses (a file in the middle of it, a NUL byte).
function isFile(root: string, path: string): boolean {
  try {
    return statSync(join(root, path), { throwIfNoEntry: false })?.isFile() === true;
  } catch {
    return false;
  }
}

// The lines of a Markdown file that are not inside a fenced code block, so a "## Tested: ..." shown as an example is not a record.
function proseLines(text: string): string[] {
  const lines: string[] = [];
  let fence: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark) {
      if (fence === null) fence = mark[0]!;
      else if (mark[0] === fence) fence = null;
    } else if (fence === null) lines.push(line.trimEnd());
  }
  return lines;
}

// Why a registry entry's claim is not backed, or null when it is. Never throws on a malformed entry.
//   planned        no delivered_on and no evidence
//   live           delivered_on is trifecta or managed_stack, and evidence is a non-empty string
//   trifecta       evidence is an existing file under src/
//   managed_stack  evidence is "docs/offers/starter/delivery-stack.md#Tested: <what>", and that file has the level-2 heading
//                  "## Tested: <what>" outside a code fence. Such a heading is the record of the internal test with one real
//                  client (Decision 2).
export function evidenceProblem(entry: ModuleEntry, root: string = process.cwd()): string | null {
  const who = entry.name;
  if (entry.status === "planned") return entry.delivered_on === null && entry.evidence === null ? null : `${who}: a planned module has no delivered_on and no evidence`;
  if (entry.status !== "live") return `${who}: status must be "live" or "planned", not "${String(entry.status)}"`;
  if (entry.delivered_on === null) return `${who}: a live module must say who delivers it (trifecta or managed_stack)`;
  if (entry.delivered_on !== "trifecta" && entry.delivered_on !== "managed_stack") return `${who}: delivered_on must be "trifecta" or "managed_stack", not "${String(entry.delivered_on)}"`;
  const evidence = typeof entry.evidence === "string" ? entry.evidence.trim() : "";
  if (!evidence) return `${who}: a live module needs evidence, and it has none`;
  if (evidence.split(/[\\/]/).includes("..")) return `${who}: evidence "${evidence}" must not contain ".."`;

  if (entry.delivered_on === "trifecta") {
    if (!evidence.startsWith("src/")) return `${who}: trifecta evidence must be a file under src/, not "${evidence}"`;
    return isFile(root, evidence) ? null : `${who}: evidence "${evidence}" is not an existing file`;
  }

  const at = evidence.indexOf("#");
  const path = at < 0 ? evidence : evidence.slice(0, at);
  const heading = at < 0 ? "" : evidence.slice(at + 1);
  if (path !== MANAGED_STACK_DOC) return `${who}: managed-stack evidence must cite ${MANAGED_STACK_DOC}#${TESTED_PREFIX}<what>`;
  if (!heading.startsWith(TESTED_PREFIX) || heading.length === TESTED_PREFIX.length) return `${who}: managed-stack evidence must cite a heading that starts with "${TESTED_PREFIX}" (the test record), not "${heading}"`;
  if (!isFile(root, path)) return `${who}: ${path} does not exist`;
  let text: string;
  try {
    text = readFileSync(join(root, path), "utf8");
  } catch {
    return `${who}: ${path} cannot be read`;
  }
  return proseLines(text).includes(`## ${heading}`) ? null : `${who}: ${path} has no heading "## ${heading}" outside a code fence`;
}
