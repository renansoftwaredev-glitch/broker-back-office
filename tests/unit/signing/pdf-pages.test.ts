import { readdirSync, readFileSync, statSync } from "node:fs";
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

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

test("no server file imports pdfjs-dist", () => {
  const importers = files("src").filter((path) => /["']pdfjs-dist(\/[^"']*)?["']/.test(readFileSync(path, "utf8")));
  expect(importers.length).toBeGreaterThan(0); // the page drawer itself
  for (const path of importers) {
    const source = readFileSync(path, "utf8");
    expect(source.trimStart().startsWith('"use client";'), path).toBe(true);
    expect(source, path).not.toMatch(/from ["']pdfjs-dist\/web/); // no pdf_viewer, no text, annotation or scripting layer
    expect(source, path).not.toMatch(/import\s(?!type\s)[^;]*from ["']pdfjs-dist["']/); // loaded on demand in the browser, never at import
  }
});
