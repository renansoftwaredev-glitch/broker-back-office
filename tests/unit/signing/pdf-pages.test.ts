import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vitest";

// pdf.js reads PDFs that anyone may have made (a signer's document, a template's upload): it runs only in the browser, with eval off and
// XFA off, and draws to a canvas only (Task 85b, I24; GHSA-wgrm-67xf-hhpq).
const calls = vi.hoisted(() => ({ args: [] as unknown[] }));
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: (args: unknown) => {
    calls.args.push(args);
    return { promise: Promise.resolve({ numPages: 1 }) };
  },
}));

test("pdf-pages passes isEvalSupported false and enableXfa false", async () => {
  const { loadPdf } = await import("@/components/pdf-pages");
  const data = new Uint8Array([37, 80, 68, 70]);
  await loadPdf(data);
  expect(calls.args).toHaveLength(1);
  expect(calls.args[0]).toMatchObject({ data, isEvalSupported: false, enableXfa: false });
  expect(calls.args[0]).not.toHaveProperty("enableScripting", true);
});

// C159: one directory listing (no stat per entry) and each file read once, all at once, so the walk stays far inside the test's time on a
// busy machine (it read every file twice, one after another)
const sources = async (dir: string) =>
  Promise.all(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(c|m)?[jt]sx?$/.test(entry.name)) // fix round 2 M-7: plain JavaScript too
      .map(async (entry) => {
        const path = join(entry.parentPath, entry.name);
        return { path, source: await readFile(path, "utf8") };
      }),
  );

// Ruling EN645, the one server importer: the bank-statement reader's text-layer scan (spec §16.5, D30), in the server-only statement-scan.ts
// (EN647 M13). pdfjs-dist 6.3.289 has no eval path left (GHSA-wgrm-67xf-hhpq), so the version is pinned here: a change re-opens EN645. The
// scan loads it on demand (in a worker thread), with XFA off and no fonts, through one getDocument call, and never the web layers.
const SERVER_SCAN = "src/lib/funding/statement-scan.ts";
const Q = "[\"'`]"; // an import's quotes, backticks too (EN647 M9)
const PDFJS = new RegExp(String.raw`${Q}pdfjs-dist(/[^"'\`]*)?${Q}`);
// fix round 2 M-7: "import{x}from'pdfjs-dist'" too (no spaces), never a dynamic import( call
const STATIC = new RegExp(String.raw`\bimport\b(?!\s*\()(?!\s+type\b)[^;]*from\s*${Q}pdfjs-dist(/[^"'\`]*)?${Q}`);
const STATIC_ROOT = new RegExp(String.raw`\bimport\b(?!\s*\()(?!\s+type\b)[^;]*from\s*${Q}pdfjs-dist${Q}`);
const SIDE_EFFECT = new RegExp(String.raw`import\s*${Q}pdfjs-dist`);
const RE_EXPORT = new RegExp(String.raw`export\s[^;]*from\s*${Q}pdfjs-dist`);
const DYNAMIC = new RegExp(String.raw`import\(\s*${Q}pdfjs-dist`, "g");

test("pdfjs-dist is pinned at 6.3.289 (EN645), and that is the copy installed (fix round 2 M-7)", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { dependencies: Record<string, string> };
  expect(pkg.dependencies["pdfjs-dist"]).toBe("6.3.289");
  expect((JSON.parse(readFileSync("node_modules/pdfjs-dist/package.json", "utf8")) as { version: string }).version).toBe("6.3.289");
});

test("no server file imports pdfjs-dist, but the statement reader's scan", async () => {
  const importers = (await sources("src")).filter(({ source }) => source.includes("pdfjs-dist") && PDFJS.test(source));
  expect(importers.length).toBeGreaterThan(0); // the page drawer itself
  expect(importers.map(({ path }) => path.replaceAll("\\", "/"))).toContain(SERVER_SCAN);
  for (const { path, source } of importers) {
    expect(source, path).not.toMatch(SIDE_EFFECT); // no side-effect import
    expect(source, path).not.toMatch(RE_EXPORT); // no re-export
    expect(source, path).not.toMatch(new RegExp(`${Q}pdfjs-dist/web`)); // no pdf_viewer, no text, annotation or scripting layer
    if (path.replaceAll("\\", "/") === SERVER_SCAN) {
      expect(source.startsWith('import "server-only";'), path).toBe(true);
      expect(source, path).not.toMatch(STATIC); // no static import of any part
      expect(source.match(DYNAMIC) ?? [], path).toEqual(['import("pdfjs-dist']);
      expect(source, path).toContain('import("pdfjs-dist/legacy/build/pdf.mjs")');
      expect(source.split("getDocument(").length - 1, path).toBe(1);
      expect(source.match(new RegExp(`${Q}pdfjs-dist`, "g")) ?? [], path).toHaveLength(1); // one quoted specifier, in the one import
      const options = /getDocument\(\{[^}]*\}\)/.exec(source)?.[0] ?? "";
      expect(options, path).not.toContain("...");
      for (const key of ["enableXfa", "disableFontFace"]) expect(options.split(key).length - 1, `${path}: ${key} once`).toBe(1); // no duplicate key
      expect(options, path).toMatch(/\benableXfa: false\b/);
      expect(options, path).toMatch(/\bdisableFontFace: true\b/);
      continue;
    }
    expect(source.trimStart().startsWith('"use client";'), path).toBe(true);
    expect(source, path).not.toMatch(STATIC_ROOT); // loaded on demand in the browser, never at import
  }
});
