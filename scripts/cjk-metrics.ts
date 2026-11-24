// C606: the CJK font's characters and widths as a small table (src/assets/fonts/NotoSansCJKjp-metrics.json, about 40 KB), so the fit and
// print checks, which run on every send path, never read the 14 MB font (src/lib/signing/fonts.ts). Only the characters the CJK font draws
// (cjkDraws: CJK and the space), each run of code points with one advance width as [first, last, width].
//   Run: npx tsx scripts/cjk-metrics.ts   (after the font changes; tests/unit/signing/cjk-metrics.test.ts checks the file is this output)
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import fontkit from "@pdf-lib/fontkit";
import { cjkDraws } from "../src/lib/signing/fonts";

export const FONT = fileURLToPath(new URL("../src/assets/fonts/NotoSansCJKjp-Regular.ttf", import.meta.url));
export const TABLE = fileURLToPath(new URL("../src/assets/fonts/NotoSansCJKjp-metrics.json", import.meta.url));

type Font = { unitsPerEm: number; characterSet: number[]; glyphForCodePoint(cp: number): { advanceWidth: number } };

export function cjkTable(bytes: Uint8Array): { unitsPerEm: number; runs: [number, number, number][] } {
  const font = fontkit.create(bytes) as unknown as Font;
  const runs: [number, number, number][] = [];
  for (const cp of [...font.characterSet].filter(cjkDraws).sort((a, b) => a - b)) {
    const width = font.glyphForCodePoint(cp).advanceWidth;
    const last = runs.at(-1);
    if (last && last[1] === cp - 1 && last[2] === width) last[1] = cp;
    else runs.push([cp, cp, width]);
  }
  return { unitsPerEm: font.unitsPerEm, runs };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  writeFileSync(TABLE, `${JSON.stringify(cjkTable(new Uint8Array(readFileSync(FONT))))}\n`);
  console.log(`Wrote ${TABLE}`);
}
