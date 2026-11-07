import { readdirSync } from "node:fs";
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
      .filter((entry) => entry.isFile() && /\.(ts|tsx)$/.test(entry.name))
      .map(async (entry) => {
        const path = join(entry.parentPath, entry.name);
        return { path, source: await readFile(path, "utf8") };
      }),
  );

// Ruling EN645, the one server importer: the bank-statement reader's text-layer scan (spec §16.5, D30). pdfjs-dist 6.3.289 has no eval path
// left (GHSA-wgrm-67xf-hhpq); the scan loads it on demand, with XFA off and no fonts, and never the web layers.
const SERVER_SCAN = "src/lib/funding/statements.ts";

test("no server file imports pdfjs-dist, but the statement reader's scan", async () => {
  const importers = (await sources("src")).filter(({ source }) => source.includes("pdfjs-dist") && /["']pdfjs-dist(\/[^"']*)?["']/.test(source));
  expect(importers.length).toBeGreaterThan(0); // the page drawer itself
  for (const { path, source } of importers) {
    if (path.replaceAll("\\", "/") === SERVER_SCAN) {
      expect(source, path).not.toMatch(/import\s(?!type\s)[^;]*from ["']pdfjs-dist(\/[^"']*)?["']/); // no static import of any part
      expect(source, path).toContain('import("pdfjs-dist/legacy/build/pdf.mjs")');
      expect(source, path).not.toMatch(/["']pdfjs-dist\/web/);
      const options = /getDocument\(\{[^}]*\}\)/.exec(source)?.[0] ?? "";
      expect(options, path).toMatch(/\benableXfa: false\b/);
      expect(options, path).toMatch(/\bdisableFontFace: true\b/);
      continue;
    }
    expect(source.trimStart().startsWith('"use client";'), path).toBe(true);
    expect(source, path).not.toMatch(/from ["']pdfjs-dist\/web/); // no pdf_viewer, no text, annotation or scripting layer
    expect(source, path).not.toMatch(/import\s(?!type\s)[^;]*from ["']pdfjs-dist["']/); // loaded on demand in the browser, never at import
  }
});
