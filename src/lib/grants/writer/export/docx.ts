// Grant writer Phase 4 Task 19 (spec §15.2, P4-6; rulings T19-c, T19-d): a minimal Office Open XML document of headings, paragraphs and
// tables, zipped by zip.ts. Every input text is a text node: CR LF and a lone CR become LF, the characters XML 1.0 forbids are stripped
// (controls other than tab, LF, CR, VT and FF; U+FFFE, U+FFFF; a surrogate not in a pair), with DEL and the C1 controls (ruling T20-d),
// and the five XML entities are escaped, so
// nothing from the input becomes markup and no input reaches an attribute. A tab, a line break, a vertical tab (Office's soft line break)
// and a form feed become Word's w:tab, w:br and page break, which extract/docx-text.ts reads back as a tab and LFs. The title is the core
// properties' title only. Each watermark is a paragraph of a page header part, word/header1.xml, so Word shows it on every page; with no
// watermark the package holds the six parts of §15.2 and word/settings.xml (compatibility mode 15, so Word opens it as a current document).
// Two adjacent tables get an empty paragraph between them, or Word merges them. US Letter, Times New Roman, single spacing; 12 pt type and
// 1-inch margins (§15.3's default) unless a format is given (Task 21, ruling T21-c: the funder's format, as the PDF takes it), with the
// headings at 4/3 and 7/6 of the type as in the PDF. Same input and date, same bytes. Pure.
import { zip } from "./zip";

export type DocBlock =
  | { kind: "heading"; level: 1 | 2; text: string }
  | { kind: "paragraph"; text: string; highlight?: boolean }
  | { kind: "table"; header: string[]; rows: string[][] };

const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`;
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PAGE_WIDTH = 12_240; // twips: 8.5 inches

// XML 1.0's Char production leaves these out, but VT and FF, which run() writes as breaks; with the u flag a surrogate pair is one
// character and only a lone half is \p{Cs}. DEL and the C1 controls (U+007F to U+009F) never belong in a grant document either (ruling
// T20-d). pdf.ts drops the same set (ruling T20-b), so both files carry the same text.
export const FORBIDDEN = /[\u0000-\u0008\u000E-\u001F\u007F-\u009F\uFFFE\uFFFF]|\p{Cs}/gu;
const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
const clean = (text: string) => text.replace(/\r\n?/g, "\n").replace(FORBIDDEN, "");
const escape = (text: string) => text.replace(/[&<>"']/g, (char) => ENTITIES[char]!);
const BREAKS = new Map([
  ["\t", "<w:tab/>"],
  ["\n", "<w:br/>"],
  ["\v", "<w:br/>"],
  ["\f", `<w:br w:type="page"/>`],
]);

/** One run of the text: w:t pieces, with each tab and break as Word's own element. */
const run = (text: string, props = "") =>
  `<w:r>${props}${clean(text)
    .split(/([\t\n\v\f])/)
    .map((piece) => BREAKS.get(piece) ?? (piece && `<w:t xml:space="preserve">${escape(piece)}</w:t>`))
    .join("")}</w:r>`;
const paragraph = (text: string, { style, props }: { style?: "Heading1" | "Heading2"; props?: string } = {}) =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${run(text, props)}</w:p>`;

/** A grid of equal columns across the text width, the header row bold and repeated on each page. Every row has the header's cell count. */
function table({ header, rows }: Extract<DocBlock, { kind: "table" }>, textWidth: number) {
  if (!header.length || rows.some((row) => row.length !== header.length)) throw new RangeError("docx_table");
  const width = Math.floor(textWidth / header.length);
  const cells = (texts: string[], props?: string) => texts.map((text) => `<w:tc>${paragraph(text, { props })}</w:tc>`).join("");
  return (
    `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${width * header.length}" w:type="dxa"/></w:tblPr>` +
    `<w:tblGrid>${`<w:gridCol w:w="${width}"/>`.repeat(header.length)}</w:tblGrid>` +
    `<w:tr><w:trPr><w:tblHeader/></w:trPr>${cells(header, "<w:rPr><w:b/></w:rPr>")}</w:tr>` +
    rows.map((row) => `<w:tr>${cells(row)}</w:tr>`).join("") +
    `</w:tbl>`
  );
}

const block = (item: DocBlock, textWidth: number) =>
  item.kind === "heading"
    ? paragraph(item.text, { style: item.level === 2 ? "Heading2" : "Heading1" })
    : item.kind === "paragraph"
      ? paragraph(item.text, { props: item.highlight ? `<w:rPr><w:highlight w:val="yellow"/></w:rPr>` : "" })
      : table(item, textWidth);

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
// sizes in half points: 24, 32 and 28 at 12 pt
const styles = (size: number) =>
  `${XML}<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr>` +
  `<w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:eastAsia="${FONT}" w:cs="${FONT}"/><w:sz w:val="${Math.round(size * 2)}"/><w:szCs w:val="${Math.round(size * 2)}"/><w:lang w:val="en-US"/>` +
  `</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
  `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
  heading(1, Math.round((size * 8) / 3)) +
  heading(2, Math.round((size * 7) / 3)) +
  `<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/>` +
  `<w:tblPr><w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>` +
  `<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:tblPr><w:tblBorders>` +
  ["top", "left", "bottom", "right", "insideH", "insideV"].map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`).join("") +
  `</w:tblBorders></w:tblPr></w:style></w:styles>`;
const SETTINGS = `${XML}<w:settings xmlns:w="${W}"><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;

export function docx(
  doc: { title: string; watermarks: string[]; blocks: DocBlock[]; format?: { fontSizePt: number; marginPt: number } },
  createdAt: Date,
): Uint8Array {
  const at = createdAt.toISOString().replace(/\.\d{3}Z$/, "Z"); // W3CDTF to the second; an invalid Date throws a RangeError here
  const header = doc.watermarks.length > 0;
  const { fontSizePt, marginPt } = doc.format ?? { fontSizePt: 12, marginPt: 72 };
  const margin = Math.round(marginPt * 20); // twips
  const fromEdge = Math.min(720, Math.round(margin / 2)); // the header and footer sit inside the margin
  const parts: [name: string, xml: string][] = [
    [
      "[Content_Types].xml",
      `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
        override("/word/document.xml", "officedocument.wordprocessingml.document.main+xml") +
        override("/word/styles.xml", "officedocument.wordprocessingml.styles+xml") +
        override("/word/settings.xml", "officedocument.wordprocessingml.settings+xml") +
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
      `${XML}<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>` +
        doc.blocks.map((item, i) => (item.kind === "table" && doc.blocks[i - 1]?.kind === "table" ? "<w:p/>" : "") + block(item, PAGE_WIDTH - 2 * margin)).join("") +
        `<w:sectPr>${header ? `<w:headerReference w:type="default" r:id="rId3"/>` : ""}` +
        `<w:pgSz w:w="${PAGE_WIDTH}" w:h="15840"/><w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" ` +
        `w:header="${fromEdge}" w:footer="${fromEdge}" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    ],
    ["word/styles.xml", styles(fontSizePt)],
    ["word/settings.xml", SETTINGS],
    // rId3 is the header's, as the section's headerReference says
    [
      "word/_rels/document.xml.rels",
      rels([[`${R}/styles`, "styles.xml"], [`${R}/settings`, "settings.xml"], ...(header ? [[`${R}/header`, "header1.xml"] as [string, string]] : [])]),
    ],
    [
      "docProps/core.xml",
      `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" ` +
        `xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escape(clean(doc.title).replace(/[\v\f]/g, "\n"))}</dc:title>` +
        `<dcterms:created xsi:type="dcterms:W3CDTF">${at}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${at}</dcterms:modified></cp:coreProperties>`,
    ],
  ];
  if (header)
    parts.push([
      "word/header1.xml",
      `${XML}<w:hdr xmlns:w="${W}">` +
        doc.watermarks.map((mark) => `<w:p><w:pPr><w:jc w:val="center"/></w:pPr>${run(mark, `<w:rPr><w:b/><w:color w:val="C00000"/></w:rPr>`)}</w:p>`).join("") +
        `</w:hdr>`,
    ]);
  const encoder = new TextEncoder();
  return zip(
    parts.map(([name, xml]) => ({ name, data: encoder.encode(xml) })),
    createdAt,
  );
}
