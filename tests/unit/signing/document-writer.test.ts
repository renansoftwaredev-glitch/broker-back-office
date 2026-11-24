// @vitest-environment happy-dom
import { act, createElement, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { DocumentWriter, edgeOf, outOfValue, type WriterApi } from "@/components/document-writer";
import { type WrittenDocument, writtenSchema } from "@/lib/signing/document";

// Task QF-5: the writer's read and draw, through the real component in a DOM: what it is given comes back exactly (every block kind, the
// logo), lists a browser nests inside a paragraph are read as lists, values never touch, and a caret inside a value is moved out of it.
vi.mock("@/lib/actions/signing", () => ({ previewWrittenDocument: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// happy-dom has no editing commands (the browsers' own); the writer asks them for the toolbar's pressed states only here
Object.assign(document, { queryCommandState: () => false, execCommand: () => false });

const LOGO = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
const SIGNERS = [
  { key: 0, role: "Client" },
  { key: 1, role: "Owner" },
];
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

function open(initial: WrittenDocument | null, logo: string | null = null): RefObject<WriterApi | null> {
  const api: RefObject<WriterApi | null> = { current: null };
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root!.render(createElement(DocumentWriter, { clientId: 1, initial, initialLogo: logo, signers: SIGNERS, title: () => "Agreement", api })));
  return api;
}
const section = (n: number) => document.querySelector<HTMLElement>(`[role="textbox"][aria-label="Document text, part ${n}"]`)!;
const click = (name: string, within: ParentNode = document) =>
  act(() => [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name)!.click());

test("a written document comes back from the writer exactly as it went in: every block kind, values, a signing box, a page break, the logo", () => {
  const written = writtenSchema.parse({
    blocks: [
      { type: "heading", lines: [[{ text: "Service agreement" }]] },
      { type: "subheading", lines: [[{ text: "The parties" }]] },
      {
        type: "paragraph",
        lines: [
          [{ text: "Plain, " }, { text: "bold", bold: true }, { text: ", " }, { text: "italic", italic: true }, { text: " and " }, { text: "both", bold: true, italic: true }],
          [{ text: "Dear " }, { merge: "contact.first_name" }, { text: ", from " }, { merge: "business.name" }, { text: "." }],
        ],
      },
      { type: "bullets", lines: [[{ text: "First" }], [{ text: "Call " }, { merge: "business.phone" }, { text: " today" }]] },
      { type: "numbers", lines: [[{ text: "Step one" }], [{ text: "Step two", bold: true }]] },
      { type: "field", kind: "signature", signer: 1, label: "Your signature", required: true },
      { type: "page_break" },
      { type: "paragraph", lines: [[{ text: "Page two." }]] },
      { type: "field", kind: "text", signer: 2, label: null, required: false },
      { type: "field", kind: "date_signed", signer: 2, label: null, required: true },
    ],
  });
  const api = open(written, LOGO);
  expect(api.current!.read()).toEqual({ content: written, logo: LOGO });
});

test("lists that Chromium and WebKit nest inside a paragraph are read as lists (their list commands make <p><ul>…</ul></p>)", () => {
  const api = open(null);
  const root = section(1);
  // as the browsers' insertUnorderedList and insertOrderedList leave it, which an HTML parser never makes: built node by node
  const el = (tag: string, children: (Node | string)[]) => {
    const e = document.createElement(tag);
    e.append(...children);
    return e;
  };
  root.replaceChildren(
    el("p", ["Intro"]),
    el("p", [el("ul", [el("li", [el("i", ["First bullet"])]), el("li", ["Second bullet"])]), el("p", [el("ol", [el("li", ["Step one"])])])]),
    el("p", ["After"]),
  );
  expect(api.current!.read()).toEqual({
    content: {
      blocks: [
        { type: "paragraph", lines: [[{ text: "Intro" }]] },
        { type: "bullets", lines: [[{ text: "First bullet", italic: true }], [{ text: "Second bullet" }]] },
        { type: "numbers", lines: [[{ text: "Step one" }]] },
        { type: "paragraph", lines: [[{ text: "After" }]] },
      ],
    },
    logo: null,
  });
});

test("a value inserted at the end of a line, then another, never touch, and the caret lands right after the last one", () => {
  const api = open(null);
  document.getSelection()!.collapse(section(1).querySelector("p"), 0); // as a click in the empty page leaves it
  for (const name of ["First name", "Business phone"]) {
    click("Insert a value");
    click(name, document.querySelector('[role="group"][aria-label="Insert a value"]')!);
  }
  const p = section(1).querySelector("p")!;
  const tokens = () => Array.from(p.childNodes, (n) => (n instanceof HTMLElement && n.dataset.merge ? `[${n.dataset.merge}]` : n.nodeName === "BR" ? "<br>" : n.textContent)).filter((t) => t !== "");
  // fix round 1 (M2): nothing after the last value, so what is typed later at the line's end follows it with no stray space
  expect(tokens().join("|")).toBe("[contact.first_name]| |[business.phone]|<br>");
  const selection = document.getSelection()!;
  const phone = p.querySelector("[data-merge='business.phone']")!;
  expect(selection.anchorNode).toBe(p);
  expect(p.childNodes[selection.anchorOffset - 1]).toBe(phone);
  expect(api.current!.read()).toEqual({
    content: { blocks: [{ type: "paragraph", lines: [[{ merge: "contact.first_name" }, { text: " " }, { merge: "business.phone" }]] }] },
    logo: null,
  });
  // a value inserted right before another one gets a space after it too
  selection.collapse(p, 0);
  click("Insert a value");
  click("Email", document.querySelector('[role="group"][aria-label="Insert a value"]')!);
  expect(tokens().join("|")).toBe("[contact.email]| |[contact.first_name]| |[business.phone]|<br>");
});

test("a space typed after a value at a line's end opens again as a no-break space, so it does not collapse (fix round 1, M1)", () => {
  const written = writtenSchema.parse({ blocks: [{ type: "paragraph", lines: [[{ text: "Hi " }, { merge: "contact.first_name" }, { text: " " }], [{ merge: "contact.first_name" }, { text: " " }, { merge: "business.phone" }]] }] });
  const api = open(written);
  const p = section(1).querySelector("p")!;
  const texts = Array.from(p.childNodes).filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent);
  // the line's end: no-break; between two values: a plain space, so the line may still break there
  expect(texts).toEqual(["Hi ", String.fromCharCode(0xa0), " "]);
  expect(api.current!.read()).toEqual({ content: written, logo: null });
});

// Fix round 2 (R1): the browsers' own nesting stays (undo understands it); a box, a page break and the style menu use the innermost list
// or block the caret is in. Built node by node, as Chromium and WebKit's list commands leave it (an HTML parser never nests a list in a <p>).
const el = (tag: string, children: (Node | string)[]) => {
  const e = document.createElement(tag);
  e.append(...children);
  return e;
};

test("a page break and a box land after the paragraph or list the caret is in when the browser nested them in one paragraph", () => {
  const api = open(null);
  const terms = document.createTextNode("Terms apply.");
  const second = document.createTextNode("Second");
  section(1).replaceChildren(el("p", ["Intro"]), el("p", [el("ul", [el("li", ["First"]), el("li", [second])]), el("p", [terms]), el("p", ["Payment is due."])]));
  act(() => document.getSelection()!.collapse(terms, 2));
  click("Page break");
  act(() => document.getSelection()!.collapse(second, 2));
  click("Add a signing box");
  click("Add it after this paragraph", document.querySelector('[role="group"][aria-label="Add a signing box"]')!);
  expect(api.current!.read()).toEqual({
    content: {
      blocks: [
        { type: "paragraph", lines: [[{ text: "Intro" }]] },
        { type: "bullets", lines: [[{ text: "First" }], [{ text: "Second" }]] },
        { type: "field", kind: "signature", signer: 1, label: null, required: true },
        { type: "paragraph", lines: [[{ text: "Terms apply." }]] },
        { type: "page_break" },
        { type: "paragraph", lines: [[{ text: "Payment is due." }]] },
      ],
    },
    logo: null,
  });
});

// Fix round 3 (N2): the split after a list nested as the paragraph's last child copies that paragraph empty; an empty block is no line
test("a box after a bulleted middle line leaves no empty line under it", () => {
  const api = open(null);
  const b = document.createTextNode("B");
  section(1).replaceChildren(el("p", ["A"]), el("p", [el("ul", [el("li", [b])])]), el("p", ["C"]));
  act(() => document.getSelection()!.collapse(b, 1));
  click("Add a signing box");
  click("Add it after this paragraph", document.querySelector('[role="group"][aria-label="Add a signing box"]')!);
  expect(api.current!.read()).toEqual({
    content: {
      blocks: [
        { type: "paragraph", lines: [[{ text: "A" }]] },
        { type: "bullets", lines: [[{ text: "B" }]] },
        { type: "field", kind: "signature", signer: 1, label: null, required: true },
        { type: "paragraph", lines: [[{ text: "C" }]] },
      ],
    },
    logo: null,
  });
});

// Fix round 4 (T3): an empty block between words typed straight into the section still ends the line before it
test("words, an empty block, then words read as two lines", () => {
  const api = open(null);
  section(1).replaceChildren("Loose one", document.createElement("p"), "Loose two");
  expect(api.current!.read()).toEqual({
    content: { blocks: [{ type: "paragraph", lines: [[{ text: "Loose one" }]] }, { type: "paragraph", lines: [[{ text: "Loose two" }]] }] },
    logo: null,
  });
});

// Fix round 3 (N1): a list command that takes a value away (Chromium deletes it, WebKit can delete its line) is undone at once, with a
// note; one that keeps every value is left as it is. The browsers' commands are stood in for here; the e2e runs the real ones.
test("a list command that would take a value away is undone and says what works; one that keeps them is kept", () => {
  const written = writtenSchema.parse({ blocks: [{ type: "paragraph", lines: [[{ text: "Dear " }, { merge: "contact.first_name" }]] }] });
  open(written);
  const p = section(1).querySelector("p")!;
  const calls: string[] = [];
  let taken: Element | null = null;
  let drop = true;
  Object.assign(document, {
    execCommand: (name: string) => {
      calls.push(name);
      if (name === "insertUnorderedList" && drop) {
        taken = p.querySelector("[data-merge]");
        taken?.remove();
      }
      if (name === "undo" && taken) p.append(taken);
      return true;
    },
  });
  act(() => document.getSelection()!.collapse(p.firstChild!, 2));
  click("Bulleted list");
  expect(calls).toEqual(["defaultParagraphSeparator", "insertUnorderedList", "undo"]);
  expect(p.querySelectorAll("[data-merge]")).toHaveLength(1);
  const note = () => Array.from(document.querySelectorAll('[role="status"]'), (n) => n.textContent).find((t) => t?.includes("would remove a value"));
  expect(note()).toBe("That would remove a value. Type a word or a full stop after the value, then try again.");
  drop = false;
  calls.length = 0;
  click("Bulleted list");
  expect(calls).toEqual(["defaultParagraphSeparator", "insertUnorderedList"]);
  expect(note()).toBeUndefined();
  Object.assign(document, { execCommand: () => false });
});

test("the style menu shows the style of the line the caret is in, inside a paragraph the browser nested", () => {
  open(null);
  const head = document.createTextNode("Payment");
  const plain = document.createTextNode("Last words");
  section(1).replaceChildren(el("p", ["Intro"]), el("p", [el("ul", [el("li", ["First"])]), el("h3", [head]), el("p", [plain])]));
  const style = document.querySelector<HTMLSelectElement>("#writer-style")!;
  act(() => document.getSelection()!.collapse(head, 2));
  expect(style.value).toBe("heading");
  act(() => document.getSelection()!.collapse(plain, 2));
  expect(style.value).toBe("paragraph");
});

test("a caret inside a value's own text is moved out of it: before the value from its start, else after it", () => {
  const p = document.body.appendChild(document.createElement("p"));
  p.innerHTML = 'Dear <span contenteditable="false" data-merge="contact.first_name">Contact first name<span class="sr-only"> (filled in from the record)</span></span>, hi';
  const value = p.querySelector<HTMLElement>("[data-merge]")!;
  const words = value.firstChild!;
  expect(outOfValue(words, 0)).toEqual([p.firstChild, 5]);
  expect(outOfValue(words, 7)).toEqual([p.lastChild, 0]);
  expect(outOfValue(value.lastChild!.firstChild!, 3)).toEqual([p.lastChild, 0]);
  expect(outOfValue(value, 0)).toEqual([p.firstChild, 5]);
  // no text next to it: the paragraph's own place before or after the value
  p.replaceChildren(value, document.createElement("br"));
  expect(outOfValue(words, 0)).toEqual([p, 0]);
  expect(outOfValue(words, 18)).toEqual([p, 1]);
  // outside any value: nothing to move
  expect(outOfValue(p, 1)).toBeNull();
});

test("a click on the page's margin types at the first or last place of the nearest part: inside its line, before the line's closing <br>", () => {
  const part = document.body.appendChild(document.createElement("div"));
  part.innerHTML = "<h3>Title</h3><p>Words <b>bold</b></p>";
  expect(edgeOf(part, true)).toEqual([part.querySelector("h3")!.firstChild, 0]);
  expect(edgeOf(part, false)).toEqual([part.querySelector("b")!.firstChild, 4]);
  part.innerHTML = "<p><br></p>";
  expect(edgeOf(part, true)).toEqual([part.firstChild, 0]);
  expect(edgeOf(part, false)).toEqual([part.firstChild, 0]);
  part.innerHTML = "<ul><li>One</li><li>Two</li></ul>";
  expect(edgeOf(part, false)).toEqual([part.querySelectorAll("li")[1]!.firstChild, 3]);
});

// ES-2b fix round 1 (correctness 3): a move, an added or removed block and the logo are no input events, so the writer says each change
// itself (onEdit), and the template editor saves as you go on it; opening the writer, and a render that changes nothing, say nothing
test("onEdit is called on every block or logo change, never when nothing changed", () => {
  const onEdit = vi.fn();
  const written = writtenSchema.parse({
    blocks: [
      { type: "paragraph", lines: [[{ text: "Terms." }]] },
      { type: "field", kind: "signature", signer: 1, label: null, required: true },
      { type: "page_break" },
      { type: "paragraph", lines: [[{ text: "Page two." }]] },
    ],
  });
  const api: RefObject<WriterApi | null> = { current: null };
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const render = () => act(() => root!.render(createElement(DocumentWriter, { clientId: 1, initial: written, initialLogo: LOGO, signers: SIGNERS, title: () => "Agreement", api, onEdit })));
  render();
  render(); // the editor's own render: nothing changed
  expect(onEdit).not.toHaveBeenCalled();
  click("Move down");
  expect(onEdit).toHaveBeenCalledTimes(1);
  click("Remove");
  expect(onEdit).toHaveBeenCalledTimes(2);
  click("Remove logo");
  expect(onEdit).toHaveBeenCalledTimes(3);
});
