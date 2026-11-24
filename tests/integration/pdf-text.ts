// The text drawn on every page of a PDF as a reader extracts it, one item per line (Task ES-2a: the signed copy draws with embedded Unicode
// fonts, so its text is read through their ToUnicode maps, not from the content streams' bytes).
export async function pdfText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: bytes.slice(), disableFontFace: true, useSystemFonts: false }).promise;
  const parts: string[] = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    for (const item of (await (await doc.getPage(i)).getTextContent()).items) if ("str" in item && item.str.trim()) parts.push(item.str);
  }
  return parts.join("\n");
}
