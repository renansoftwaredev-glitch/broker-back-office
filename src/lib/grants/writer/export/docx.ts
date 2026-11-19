// Grant writer Phase 4 Task 19 (spec §15.2, P4-6): a minimal Office Open XML document of headings, paragraphs and tables, zipped by zip.ts.
// Every input text is a text node: the characters XML 1.0 forbids are stripped (controls other than tab, LF and CR; U+FFFE, U+FFFF; a
// surrogate not in a pair), CR LF and a lone CR become LF, and the five XML entities are escaped, so nothing from the input becomes markup
// and no input reaches an attribute. A tab and a line break become Word's w:tab and w:br, which extract/docx-text.ts reads back as the same
// characters. The title is the core properties' title only. The watermark is the text of a page header part, word/header1.xml, so Word
// shows it on every page; without one the package holds exactly the six parts of §15.2. US Letter, 1-inch margins, Times New Roman 12 pt,
// single spacing (§15.3's default). Same input and date, same bytes. Pure.
import { zip } from "./zip";

export type DocBlock =
  | { kind: "heading"; level: 1 | 2; text: string }
  | { kind: "paragraph"; text: string; highlight?: boolean }
  | { kind: "table"; header: string[]; rows: string[][] };

const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`;
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const TEXT_WIDTH = 9_360; // twips: 8.5 inches less two 1-inch margins

// XML 1.0's Char production leaves these out; with the u flag a surrogate pair is one character and only a lone half is \p{Cs}
const FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|\p{Cs}/gu;
const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
const clean = (text: string) => text.replace(/\r\n?/g, "\n").replace(FORBIDDEN, "");
const escape = (text: string) => text.replace(/[&<>"']/g, (char) => ENTITIES[char]!);

/** One run of the text: w:t pieces, with each tab and line break as Word's own element. */
const run = (text: string, props = "") =>
  `<w:r>${props}${clean(text)
    .split(/([\t\n])/)
    .map((piece) => (piece === "\t" ? "<w:tab/>" : piece === "\n" ? "<w:br/>" : piece && `<w:t xml:space="preserve">${escape(piece)}</w:t>`))
    .join("")}</w:r>`;
const paragraph = (text: string, { style, props }: { style?: "Heading1" | "Heading2"; props?: string } = {}) =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${run(text, props)}</w:p>`;

/** A grid of equal columns, the header row bold and repeated on each page. Every row has the header's cell count. */
function table({ header, rows }: Extract<DocBlock, { kind: "table" }>) {
  if (!header.length || rows.some((row) => row.length !== header.length)) throw new RangeError("docx_table");
  const width = Math.floor(TEXT_WIDTH / header.length);
  const cells = (texts: string[], props?: string) => texts.map((text) => `<w:tc>${paragraph(text, { props })}</w:tc>`).join("");
  return (
    `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${width * header.length}" w:type="dxa"/></w:tblPr>` +
    `<w:tblGrid>${`<w:gridCol w:w="${width}"/>`.repeat(header.length)}</w:tblGrid>` +
    `<w:tr><w:trPr><w:tblHeader/></w:trPr>${cells(header, "<w:rPr><w:b/></w:rPr>")}</w:tr>` +
    rows.map((row) => `<w:tr>${cells(row)}</w:tr>`).join("") +
    `</w:tbl>`
  );
}

const block = (item: DocBlock) =>
  item.kind === "heading"
    ? paragraph(item.text, { style: item.level === 2 ? "Heading2" : "Heading1" })
    : item.kind === "paragraph"
      ? paragraph(item.text, { props: item.highlight ? `<w:rPr><w:highlight w:val="yellow"/></w:rPr>` : "" })
      : table(item);

const rels = (targets: [type: string, target: string][]) =>
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  targets.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${type}" Target="${target}"/>`).join("") +
  `</Relationships>`;

const override = (part: string, type: string) => `<Override PartName="${part}" ContentType="application/vnd.openxmlformats-${type}"/>`;
const heading = (level: 1 | 2, halfPoints: number) =>
  `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>` +
  `<w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${level - 1}"/></w:pPr>` +
  `<w:rPr><w:b/><w:sz w:val="${halfPoints}"/><w:szCs w:val="${halfPoints}"/></w:rPr></w:style>`;
const FONT = "Times New Roman";
const STYLES =
  `${XML}<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr>` +
  `<w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:eastAsia="${FONT}" w:cs="${FONT}"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US"/>` +
  `</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
  `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
  heading(1, 32) +
  heading(2, 28) +
  `<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/>` +
  `<w:tblPr><w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>` +
  `<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:tblPr><w:tblBorders>` +
  ["top", "left", "bottom", "right", "insideH", "insideV"].map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`).join("") +
  `</w:tblBorders></w:tblPr></w:style></w:styles>`;

export function docx(doc: { title: string; watermark: string | null; blocks: DocBlock[] }, createdAt: Date): Uint8Array {
  const at = createdAt.toISOString().replace(/\.\d{3}Z$/, "Z"); // W3CDTF to the second; an invalid Date throws a RangeError here
  const watermark = doc.watermark;
  const header = watermark !== null;
  const parts: [name: string, xml: string][] = [
    [
      "[Content_Types].xml",
      `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
        override("/word/document.xml", "officedocument.wordprocessingml.document.main+xml") +
        override("/word/styles.xml", "officedocument.wordprocessingml.styles+xml") +
        (header ? override("/word/header1.xml", "officedocument.wordprocessingml.header+xml") : "") +
        override("/docProps/core.xml", "package.core-properties+xml") +
        `</Types>`,
    ],
    [
      "_rels/.rels",
      rels([
        [`${R}/officeDocument`, "word/document.xml"],
        ["http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"],
      ]),
    ],
    [
      "word/document.xml",
      `${XML}<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>${doc.blocks.map(block).join("")}<w:sectPr>` +
        (header ? `<w:headerReference w:type="default" r:id="rId2"/>` : "") +
        `<w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>` +
        `</w:sectPr></w:body></w:document>`,
    ],
    ["word/styles.xml", STYLES],
    // rId2 is the header's, as the section's headerReference says
    ["word/_rels/document.xml.rels", rels([[`${R}/styles`, "styles.xml"], ...(header ? [[`${R}/header`, "header1.xml"] as [string, string]] : [])])],
    [
      "docProps/core.xml",
      `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" ` +
        `xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escape(clean(doc.title))}</dc:title>` +
        `<dcterms:created xsi:type="dcterms:W3CDTF">${at}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${at}</dcterms:modified></cp:coreProperties>`,
    ],
  ];
  if (watermark !== null)
    parts.push([
      "word/header1.xml",
      `${XML}<w:hdr xmlns:w="${W}"><w:p><w:pPr><w:jc w:val="center"/></w:pPr>${run(watermark, `<w:rPr><w:b/><w:color w:val="C00000"/></w:rPr>`)}</w:p></w:hdr>`,
    ]);
  const encoder = new TextEncoder();
  return zip(
    parts.map(([name, xml]) => ({ name, data: encoder.encode(xml) })),
    createdAt,
  );
}
