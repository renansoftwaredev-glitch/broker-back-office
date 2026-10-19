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

test("no server file imports pdfjs-dist", async () => {
  const importers = (await sources("src")).filter(({ source }) => source.includes("pdfjs-dist") && /["']pdfjs-dist(\/[^"']*)?["']/.test(source));
  expect(importers.length).toBeGreaterThan(0); // the page drawer itself
  for (const { path, source } of importers) {
    expect(source.trimStart().startsWith('"use client";'), path).toBe(true);
    expect(source, path).not.toMatch(/from ["']pdfjs-dist\/web/); // no pdf_viewer, no text, annotation or scripting layer
    expect(source, path).not.toMatch(/import\s(?!type\s)[^;]*from ["']pdfjs-dist["']/); // loaded on demand in the browser, never at import
  }
});
