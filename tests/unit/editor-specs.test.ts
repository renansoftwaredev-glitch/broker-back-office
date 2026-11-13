// Task QF-7: an editor spec (tests/e2e/**/*.editor.spec.ts, run in three browsers by playwright.editors.config.ts) drives the page as a
// person does: the mouse and page.keyboard, a locator's click, press and hover, and setInputFiles only on a file input. A value or HTML set
// by script, or a synthetic event, passes where real typing fails: the signing writer's specs set its content, passed, and the writer was
// broken for a person (QF-5). This check reads each editor spec and names every call that does not drive the page that way.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, test } from "vitest";

const E2E = "tests/e2e";

// methods that put a value in, or fire an event, without the keys and the mouse
const SCRIPTED: Record<string, string> = {
  fill: "fill() sets the value: click the field and type with page.keyboard",
  clear: "clear() empties the value by script: select it with the keys (ControlOrMeta+a) and press Backspace",
  pressSequentially: "pressSequentially() types into a locator: click the field and type with page.keyboard",
  selectOption: "selectOption() sets the value: open the select and choose with the keys",
  insertText: "insertText() puts text in with no key presses: type it with page.keyboard.type",
  setContent: "setContent() writes the page's HTML",
  dispatchEvent: "dispatchEvent() fires a synthetic event: do it with the mouse or the keys",
  setChecked: "setChecked() sets the box by script: click it",
};
// event constructors: an event made by script
const SYNTHETIC = /^(|Input|Clipboard|Keyboard|Composition|Drag|Mouse|Pointer|Focus|Touch|Wheel|Custom)Event$|^DataTransfer$/;
// in the page, by evaluate: properties that hold a value or HTML, and the calls that change them or act for the person
const VALUE_PROPS = new Set(["value", "valueAsDate", "valueAsNumber", "checked", "selectedIndex", "innerHTML", "outerHTML", "innerText", "textContent", "nodeValue"]);
const VALUE_CALLS = new Set(["insertAdjacentHTML", "insertAdjacentText", "execCommand", "setRangeText", "setHTMLUnsafe", "replaceChildren"]);
const ACTION_CALLS = new Set(["click", "submit", "requestSubmit"]);
const IN_PAGE = new Set(["evaluate", "evaluateAll", "evaluateHandle", "$eval", "$$eval", "addInitScript", "waitForFunction"]);
const FILE_INPUT = /type=\\?["']?file\b/;
const IN_PAGE_SOURCE = /\.(value|innerHTML|outerHTML|innerText|textContent|checked)\s*[+]?=[^=]|insertAdjacentHTML|execCommand|dispatchEvent|new \w*Event\(/;

// Every call in an editor spec that does not drive the page with real input, as "line N: why".
export function scriptedInput(source: string): string[] {
  const file = ts.createSourceFile("spec.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const found: string[] = [];
  const at = (node: ts.Node, why: string) => found.push(`line ${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}: ${why}`);
  const walk = (node: ts.Node, visit: (node: ts.Node) => void) => {
    visit(node);
    ts.forEachChild(node, (child) => walk(child, visit));
  };

  // names kept in a const or a function, so a locator or a page script held in one is read where it was made
  const kept = new Map<string, ts.Node>();
  walk(file, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) kept.set(node.name.text, node.initializer);
    if (ts.isFunctionDeclaration(node) && node.name) kept.set(node.name.text, node);
  });
  // a node's words with every kept name it uses written out (three levels: a locator made from another)
  const spelled = (node: ts.Node, depth = 0): string => {
    let words = node.getText(file);
    if (depth < 3)
      walk(node, (n) => {
        if (ts.isIdentifier(n) && kept.has(n.text) && kept.get(n.text) !== node) words += `\n${spelled(kept.get(n.text)!, depth + 1)}`;
      });
    return words;
  };
  const name = (n: ts.Node) => (ts.isPropertyAccessExpression(n) ? n.name.text : ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression) ? n.argumentExpression.text : undefined);

  // a script that runs in the page: it must not set a value or HTML, act for the person, or fire an event
  const scanPageScript = (script: ts.Node) => {
    if (ts.isStringLiteralLike(script) || ts.isNoSubstitutionTemplateLiteral(script)) {
      if (IN_PAGE_SOURCE.test(script.text)) at(script, "a page script sets a value or HTML, or fires an event");
      return;
    }
    if (ts.isIdentifier(script)) {
      const made = kept.get(script.text);
      if (made && (ts.isFunctionLike(made) || ts.isStringLiteralLike(made))) scanPageScript(made);
      return;
    }
    if (!ts.isFunctionLike(script)) return;
    walk(script, (n) => {
      if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
        const prop = name(n.left);
        if (prop && VALUE_PROPS.has(prop)) at(n, `evaluate sets ${prop} in the page: type it with page.keyboard`);
      }
      if (ts.isCallExpression(n)) {
        const call = name(n.expression);
        if (call && VALUE_CALLS.has(call)) at(n, `evaluate calls ${call} in the page: type it with page.keyboard`);
        if (call && ACTION_CALLS.has(call)) at(n, `evaluate calls ${call}() in the page, a synthetic action: use the mouse or the keys`);
        if (call === "setAttribute" && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0]) && n.arguments[0].text === "value") at(n, "evaluate sets the value attribute");
      }
    });
  };

  walk(file, (node) => {
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && SYNTHETIC.test(node.expression.text)) {
      at(node, `new ${node.expression.text}() makes a synthetic event: do it with the mouse or the keys`);
    }
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
    const method = node.expression.name.text;
    const receiver = node.expression.expression;
    if (method in SCRIPTED) at(node, SCRIPTED[method]!);
    if (method === "type") {
      const held = ts.isIdentifier(receiver) ? kept.get(receiver.text) : receiver;
      if (!(held && ts.isPropertyAccessExpression(held) && held.name.text === "keyboard")) at(node, "type() on a locator puts its text in for you: click the field and type with page.keyboard");
    }
    if (method === "setInputFiles") {
      // page.setInputFiles(selector, files) names its input first; locator.setInputFiles(files) is the locator's
      const first = node.arguments[0];
      const target = node.arguments.length > 1 && first && ts.isStringLiteralLike(first) ? first : receiver;
      if (!FILE_INPUT.test(spelled(target))) at(node, 'setInputFiles() on something not shown to be a file input: name it input[type="file"], or click the picker and use the filechooser\'s setFiles()');
    }
    if (IN_PAGE.has(method)) node.arguments.forEach(scanPageScript);
  });
  return found;
}

// tests/e2e and its folders, every *.editor.spec.ts
function editorSpecs(dir = E2E): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name.startsWith(".") ? [] : editorSpecs(path);
    return entry.name.endsWith(".editor.spec.ts") ? [path] : [];
  });
}

test("every editor spec drives the page with the mouse and page.keyboard only", () => {
  const specs = editorSpecs();
  expect(specs.length).toBeGreaterThan(0);
  const problems = Object.fromEntries(
    specs.map((path) => [path.replaceAll("\\", "/"), scriptedInput(readFileSync(path, "utf8"))] as const).filter(([, found]) => found.length > 0),
  );
  expect(problems).toEqual({});
});

describe("the check", () => {
  test.each([
    ["fill", `await page.getByLabel("Name").fill("Pat");`],
    ["fill on the page", `await page.fill("#name", "Pat");`],
    ["clear", `await box.clear();`],
    ["type on a locator", `await page.getByLabel("Name").type("Pat");`],
    ["type on a kept locator", `const box = page.getByLabel("Name");\nawait box.type("Pat");`],
    ["pressSequentially", `await page.getByLabel("Name").pressSequentially("Pat");`],
    ["selectOption", `await page.getByLabel("Pack").selectOption("hvac");`],
    ["insertText", `await page.keyboard.insertText("Pat");`],
    ["setContent", `await page.setContent("<p>hi</p>");`],
    ["setInputFiles on a labelled input", `await page.getByLabel("Name").setInputFiles({ name: "a.pdf", mimeType: "application/pdf", buffer });`],
    ["setInputFiles by a selector that is not a file input", `await page.setInputFiles("#name", "a.pdf");`],
    ["a value set by evaluate", `await box.evaluate((el) => { (el as HTMLInputElement).value = "Pat"; });`],
    ["HTML set by evaluate", `await page.evaluate(() => { document.querySelector("div")!.innerHTML = "<b>x</b>"; });`],
    ["text set by evaluate", `await box.evaluate((el, t) => { el.textContent = t; }, "Pat");`],
    ["execCommand by evaluate", `await page.evaluate(() => document.execCommand("insertText", false, "Pat"));`],
    ["a kept page script", `const put = (el: HTMLInputElement) => { el.value = "Pat"; };\nawait box.evaluate(put);`],
    ["a page script as a string", `await page.evaluate("document.body.innerHTML = '<b>x</b>'");`],
    ["a click by evaluate", `await box.evaluate((el) => (el as HTMLElement).click());`],
    ["dispatchEvent on a locator", `await box.dispatchEvent("click");`],
    ["dispatchEvent in the page", `await box.evaluate((el) => el.dispatchEvent(new Event("input", { bubbles: true })));`],
    ["new InputEvent", `await page.evaluate(() => document.body.dispatchEvent(new InputEvent("beforeinput")));`],
    ["new ClipboardEvent", `await page.evaluate(() => { const e = new ClipboardEvent("paste"); void e; });`],
    ["new KeyboardEvent", `await page.evaluate(() => { const e = new KeyboardEvent("keydown", { key: "Enter" }); void e; });`],
    // the review's cheats (fix round 1, I2), each one line
    ["fill by a string key", `await box["fill"]("Pat");`],
    ["a kept method", `const put = box.fill;\nawait put("Pat");`],
    ["a method called by call()", `await box.fill.call(box, "Pat");`],
    ["a click by a string page script", `await page.evaluate("document.querySelector('#send').click()");`],
    ["a template page script", "await page.evaluate(`document.body.textContent = '${name}'`);"],
    ["a page script held in a property", `await box.evaluate(scripts.setHtml);`],
    ["append in the page", `await box.evaluate((el) => el.append("Pat"));`],
    ["Text.data in the page", `await page.evaluate(() => { document.body.firstChild!.data = "Pat"; });`],
    ["Object.assign in the page", `await box.evaluate((el) => Object.assign(el, { value: "Pat" }));`],
    ["createEvent in the page", `await page.evaluate(() => document.body.dispatchEvent(document.createEvent("Event")));`],
    ["addScriptTag", `await page.addScriptTag({ content: "document.body.textContent = 'Pat'" });`],
    ["addInitScript", `await page.addInitScript(() => undefined);`],
    ["new window.InputEvent", `const e = new window.InputEvent("input");`],
    ["new UIEvent", `const e = new UIEvent("input");`],
    ["new DataTransfer", `const data = new DataTransfer();`],
    ["dispatchEvent by a string key", `await box["dispatchEvent"]("click");`],
    ["a call by a computed name", `const m = "fill";\nawait box[m]("Pat");`],
    ["a dynamic import", `const { fillNewClient } = await import("./helpers");`],
    ["an import that is not on the list", `import { fillNewClient } from "./helpers";\nawait fillNewClient(page, "Pat");`],
    ["a module that is not on the list", `import { readFileSync } from "node:fs";\nreadFileSync("a");`],
    ["a function that is not written here", `await eval("page.fill('#name', 'Pat')");`],
  ])("finds %s", (_, source) => {
    expect(scriptedInput(source).length).toBeGreaterThan(0);
  });

  // an imported helper is read and checked too: a fill in a helper on the list is found, in the helper's file
  test("finds a fill hidden in an imported helper", () => {
    const helpers = `import type { Page } from "@playwright/test";\n\nexport async function hydrated(page: Page) {\n  await page.getByLabel("Name").fill("Pat");\n}\n`;
    const read = (path: string) => (path === "tests/e2e/helpers.ts" ? helpers : undefined);
    expect(scriptedInput(`import { hydrated } from "./helpers";\nawait hydrated(page);`, "tests/e2e/plant.editor.spec.ts", read)).toEqual([
      "tests/e2e/helpers.ts line 4: fill() sets the value: click the field and type with page.keyboard",
    ]);
  });
  test("finds a data helper that gets the page", () => {
    const users = `import type { Page } from "@playwright/test";\n\nexport async function signedUp(page: Page) {\n  await page.goto("/");\n}\n`;
    const read = (path: string) => (path === "tests/e2e/users.ts" ? users : undefined);
    expect(scriptedInput(`import { signedUp } from "./users";\nawait signedUp(page);`, "tests/e2e/plant.editor.spec.ts", read).length).toBeGreaterThan(0);
  });

  test("names the line of each", () => {
    expect(scriptedInput(`await page.mouse.click(1, 2);\nawait page.getByLabel("Name").fill("Pat");\n`)).toEqual(["line 2: fill() sets the value: click the field and type with page.keyboard"]);
  });

  test.each([
    ["the keyboard", `await page.keyboard.type("Pat"); await page.keyboard.press("Enter"); await sign.keyboard.down("Shift");`],
    ["a kept keyboard", `const keys = page.keyboard;\nawait keys.type("Pat");`],
    ["the mouse", `await page.mouse.move(1, 2); await page.mouse.down(); await page.mouse.up(); await page.mouse.wheel(0, 100);`],
    ["a locator's click, press, hover and focus", `await box.click(); await box.press("Enter"); await box.hover(); await box.focus(); await box.dblclick();`],
    ["setInputFiles on a file input", `await page.locator('input[type="file"]').setInputFiles({ name: "a.pdf", mimeType: "application/pdf", buffer });`],
    ["setInputFiles on a kept file input", `const picker = form.locator("input[type=file]");\nawait picker.setInputFiles("a.pdf");`],
    ["the file chooser", `const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button.click()]);\nawait chooser.setFiles("a.pdf");`],
    ["evaluate that reads", `const v = await box.evaluate((el) => (el as HTMLInputElement).value); const on = await box.evaluate((el) => el === document.activeElement);`],
    ["evaluate that slows the frames", `await page.evaluate(() => { window.requestAnimationFrame = (run) => window.setTimeout(() => run(0), 300); });`],
    ["words in comments and strings", `// never fill() the box or dispatchEvent\nconst words = "fill it in, then type";`],
  ])("lets %s through", (_, source) => {
    expect(scriptedInput(source)).toEqual([]);
  });
});
