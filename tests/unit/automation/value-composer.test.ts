import { expect, test } from "vitest";
import { piecesText, readValueNodes, type ValueNode, valuePieces } from "@/lib/automation/flow";

// EN203: the message field shows values as chips while typing ("First name", never {{…}}) and stores exactly what it stored before.
// The editor draws a text as pieces (words, values, line breaks) and reads its own nodes back; both ways must give the same text.

const SAMPLES = [
  "",
  "Hi {{contact.first_name}}, thanks for reaching out to {{business.name}}.",
  "Hi {{ contact.first_name }}!", // spaces inside the braces are kept as typed
  "Line one\nLine two\n\nLine four",
  "Ends with a break\n",
  "\nStarts with a break",
  "{{contact.first_name}}{{contact.last_name}}",
  "A {{half value and {{event.amount}} and }} braces",
  "Price {{event.amount}}\n{{nope.key}} unknown",
  "Emoji 👋 {{contact.first_name}} and tabs\tkept",
  "{{}} empty and {{ }} blank",
];

test("a text drawn as pieces reads back exactly, for every shape a message takes", () => {
  for (const text of SAMPLES) expect(piecesText(valuePieces(text)), JSON.stringify(text)).toBe(text);
});

test("a value is one piece with its label and the text as stored; a line break is its own piece", () => {
  expect(valuePieces("Hi {{ contact.first_name }},\nbye")).toEqual([
    { text: "Hi " },
    { value: "{{ contact.first_name }}", label: "First name" },
    { text: "," },
    { br: true },
    { text: "bye" },
  ]);
});

// A small stand-in for the editor's DOM: text nodes, chips (data-value), <br> and the <div> lines a browser can make on its own.
const t = (data: string): ValueNode => ({ nodeType: 3, nodeName: "#text", textContent: data, childNodes: [] });
const chip = (value: string, label: string): ValueNode => ({ nodeType: 1, nodeName: "SPAN", textContent: label, childNodes: [t(label)], getAttribute: (n) => (n === "data-value" ? value : null) });
const el = (name: string, ...kids: ValueNode[]): ValueNode => ({ nodeType: 1, nodeName: name, textContent: null, childNodes: kids, getAttribute: () => null });
const root = (...kids: ValueNode[]) => el("DIV", ...kids);

test("the editor's nodes read back as the stored text: chips as {{key}}, never their label", () => {
  expect(readValueNodes(root(t("Hi "), chip("{{contact.first_name}}", "First name"), t(", welcome.")))).toBe("Hi {{contact.first_name}}, welcome.");
  // the last <br> only holds the caret's line open (a browser adds it): it is not a line break of the text
  expect(readValueNodes(root(t("a"), el("BR")))).toBe("a");
  expect(readValueNodes(root(t("a"), el("BR"), el("BR")))).toBe("a\n");
  expect(readValueNodes(root(t("a"), el("BR"), t("b")))).toBe("a\nb");
  expect(readValueNodes(root(el("BR")))).toBe("");
  // lines a browser wrapped in <div>s
  expect(readValueNodes(root(t("a"), el("DIV", t("b")), el("DIV", el("BR"))))).toBe("a\nb\n");
  // a blank line a browser drew as an empty <div> line is a line (review I1: a pasted blank line must be kept)
  expect(readValueNodes(root(t("a"), el("DIV", el("BR")), el("DIV", t("b"))))).toBe("a\n\nb");
  expect(readValueNodes(root(el("DIV", t("x")), el("DIV", el("BR")), el("DIV", t("Thanks"))))).toBe("x\n\nThanks");
  expect(readValueNodes(root(el("DIV", t("a")), el("DIV", t("b"))))).toBe("a\nb");
  // Enter in a pre-wrap field writes "\n" text; at the very end one more holds the new line open, as a <br> would
  expect(readValueNodes(root(t("a\n\n")))).toBe("a\n");
  expect(readValueNodes(root(t("a\nb")))).toBe("a\nb");
  expect(readValueNodes(root(t("a\n\n")), { filler: false })).toBe("a\n\n");
  // a <br> just before a new <div> line ends that line: no blank line
  expect(readValueNodes(root(t("a"), el("BR"), el("DIV", t("b"))))).toBe("a\nb");
  // a no-break space a browser puts in for a typed space is a space
  expect(readValueNodes(root(t("a b")))).toBe("a b");
  // a fragment (a copied selection) keeps a final <br>: it is a real break there
  expect(readValueNodes(root(t("a"), el("BR")), { filler: false })).toBe("a\n");
});

test("what the editor draws reads back as the same text", () => {
  // the editor's own drawing: pieces to nodes as the component does (a final break gets one more <br> to hold its line open)
  const draw = (text: string): ValueNode => {
    const pieces = valuePieces(text);
    const kids = pieces.map((p) => ("br" in p ? el("BR") : "value" in p ? chip(p.value, p.label) : t(p.text)));
    if (pieces.at(-1) && "br" in pieces.at(-1)!) kids.push(el("BR"));
    return root(...kids);
  };
  for (const text of SAMPLES) expect(readValueNodes(draw(text)), JSON.stringify(text)).toBe(text);
});
