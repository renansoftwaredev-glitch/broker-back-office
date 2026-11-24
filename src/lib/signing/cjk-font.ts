import fs from "node:fs/promises";
import path from "node:path";

// C606: the 14 MB CJK font itself, read only to stamp a signed copy (stampSigned takes this reader). Only the modules that stamp a copy
// import it, so the build's file tracing puts the font in their routes alone; the fit and print checks use the font's table
// (NotoSansCJKjp-metrics.json, src/lib/signing/fonts.ts) in every route.
export const readCjkFont = (): Promise<Uint8Array> => fs.readFile(path.join(process.cwd(), "src", "assets", "fonts", "NotoSansCJKjp-Regular.ttf"));
export type CjkFontReader = typeof readCjkFont;
