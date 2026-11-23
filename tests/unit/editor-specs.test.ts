// Task QF-7: an editor spec (tests/e2e/**/*.editor.spec.ts, run in three browsers by playwright.editors.config.ts) drives the page as a
// person does. A value or HTML set by script, or a synthetic event, passes where real typing fails: the signing writer's specs set its
// content, passed, and the writer was broken for a person (QF-5). Fix round 1 (review I2) makes this check an allow list (it catches
// mistakes and the usual cheats, not a deliberate one: methods are allowed by name, imports by name, `post` on any receiver; carry C548):
// - a call is a method named on METHODS (by name: the receiver's type is not known here, so every name on it is safe on any receiver), a
//   function the file writes itself or takes as a parameter, an import on a list, or one of GLOBALS; `new` makes only CONSTRUCTORS;
// - a page script (evaluate, waitForFunction) is a function written in the file that only reads the page: no assignment, no `new`, and
//   calls only to its own functions and PAGE_READS;
// - every import is on MODULES or IMPORTS, and a helper imported from the repo is read and checked by these same rules (or is a data
//   helper that never gets the page, or the sign-in). A new name is added here by hand, where a reviewer sees it.
// focus() is on the list: it puts the keys on a control without the Tab order, which suits a finding about the keys once focus is in place.
// A finding about reaching a control uses Tab (review Minor 11).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import ts from "typescript";
import { describe, expect, test } from "vitest";

const E2E = "tests/e2e";

const METHODS = new Set([
  // locators and pages
  ...["getByRole", "getByLabel", "getByText", "locator", "filter", "first", "last", "nth", "or"],
  ...["goto", "reload", "url", "content", "context", "newPage", "setViewportSize", "scrollIntoViewIfNeeded", "waitForEvent", "waitForTimeout"],
  // waits on the network (EN857: the uploads spec waits for the page's own refresh request to end; reads only, no input)
  ...["waitForRequest", "response", "finished", "race", "then"],
  // page scripts, read by their own rules below
  ...["evaluate", "waitForFunction"],
  // real input: the mouse, page.keyboard, a locator's click, press, hover and focus, the file chooser (type and setInputFiles: rules below)
  ...["click", "dblclick", "press", "hover", "focus", "move", "down", "up", "wheel", "type", "setFiles", "setInputFiles"],
  // reads
  ...["getAttribute", "inputValue", "textContent", "allTextContents", "boundingBox"],
  // assertions
  ...["toBe", "toBeChecked", "toBeCloseTo", "toBeFocused", "toBeGreaterThan", "toBeHidden", "toBeTruthy", "toBeVisible", "toContain", "toContainText"],
  ...["toEqual", "toHaveAccessibleName", "toHaveAttribute", "toHaveCount", "toHaveText", "toHaveURL", "toHaveValue", "toMatch", "any", "arrayContaining", "poll"],
  // the test runner
  ...["describe", "configure", "beforeAll", "beforeEach", "afterAll", "use", "setTimeout", "info"],
  // data in Node: dates, numbers, strings, arrays, regular expressions, buffers, and the PDFs a spec makes to upload
  ...["now", "parse", "UTC", "getUTCDay", "toISOString", "format", "max", "concat", "map", "slice", "split", "replace", "trim", "at"],
  ...["exec", "test", "from", "alloc", "all", "create", "addPage", "drawText", "save"],
  // QF-6's editor specs (after the rebase onto feat 8b0d3cc7): a touch tap, screenshots, a second browser context, expect.soft, Node data,
  // the Resend mock's accounts, and HTTP the spec sends itself (a step's answers as setup, or a request a route must refuse); none reaches
  // the editor under test
  ...["tap", "screenshot", "count", "newContext", "close", "soft", "toBeEnabled", "push", "add", "includes", "entries", "stringify", "match"],
  ...["addAccount", "post", "ok", "status", "json", "text"],
]);
// why a name that is not on METHODS does not drive the page as a person does
const WHY: Record<string, string> = {
  fill: "fill() sets the value: click the field and type with page.keyboard",
  clear: "clear() empties the value by script: select it with the keys (ControlOrMeta+a) and press Backspace",
  pressSequentially: "pressSequentially() types into a locator: click the field and type with page.keyboard",
  selectOption: "selectOption() sets the value: open the select and choose with the keys",
  insertText: "insertText() puts text in with no key presses: type it with page.keyboard.type",
  setContent: "setContent() writes the page's HTML",
  dispatchEvent: "dispatchEvent() fires a synthetic event: do it with the mouse or the keys",
  setChecked: "setChecked() sets the box by script: click it",
  addScriptTag: "addScriptTag() runs a script in the page",
  addInitScript: "addInitScript() runs a script in every page",
  call: "call() calls a function another way: call it by its name",
  apply: "apply() calls a function another way: call it by its name",
};
const GLOBALS = new Set(["Boolean", "Number"]);
const CONSTRUCTORS = new Set(["Date", "Error", "RegExp", "Intl.DateTimeFormat"]);
// a page script's calls: its own functions, and these reads
const PAGE_READS = new Set(["getAttribute", "closest", "querySelector", "querySelectorAll", "matches", "contains", "getBoundingClientRect", "trim", "keys", "some", "every", "startsWith",
  // ES-2a fix round 1 (item 15): the signature pad's pixels, read from its canvas
  "getContext", "getImageData"]);
const IN_PAGE = new Set(["evaluate", "waitForFunction"]);
// the packages an editor spec may import from, by name (a type-only import does nothing at run time and is not checked)
const MODULES: Record<string, string[]> = { "@playwright/test": ["expect", "test"], "@pdfme/pdf-lib": ["PDFDocument"], "node:fs": ["mkdirSync"] };
// The names an editor spec, or a helper it reads, may import from the repo:
// - "read": its declaration is read and checked by these same rules;
// - "data": it runs in Node (the database, or a mock mail or Stripe server) and never gets the page (checked: each parameter has a type,
//   and none is a page, a locator or the like);
// - "sign-in": it signs in through the sign-in page and its code, before an editor is reached; no editor spec tests that page.
const IMPORTS: Record<string, "read" | "data" | "sign-in"> = {
  hydrated: "read",
  PAGE_LOAD_MS: "read",
  PDF: "read",
  LINK_COPY: "read",
  APPLY_COPY: "read", // Task F2-C1: the application's new words (src/lib/funding/apply-copy.ts)
  loginWithMfa: "sign-in",
  // QF-6's editor specs
  ...Object.fromEntries(
    ["headerPanel", "openPhase", "expectInvoiceRow", "RESEND_MOCK_PORT", "STRIPE_MOCK_PORT", "parsePort", "STRIPE_TEST", "LINK_TEXTS", "INTAKE_WORDS", "AUTH_KIND_LABELS"].map(
      (name) => [name, "read" as const],
    ),
  ),
  ...Object.fromEntries(
    ["localQuery", "signedUp", "createPackClient", "createClientAsAdmin", "deleteClientsNamed", "deleteUserByEmail", "addContact", "contactTags"]
      .concat(["seedComposer", "seedOpenDeal", "seedTeamInbox", "seedSigningRequest", "signingMethods", "seedDocumentLink"])
      .concat(["deleteE2eAuthorizations", "createMember", "enrollTotp", "seedSigningSender", "sealVaultFile", "connectStripeAccount"])
      .concat(["startResendMock", "startStripeMock"])
      .map((name) => [name, "data" as const]),
  ),
};
const PAGE_TYPES = /\b(Page|Locator|BrowserContext|Browser|Frame|FrameLocator|ElementHandle|JSHandle|Keyboard|Mouse)\b/;
const FILE_INPUT = /type=\\?["']?file\b/;

type Read = (path: string) => string | undefined;
const fromDisk: Read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined);
type Import = { from: string; name: string; typeOnly: boolean; node: ts.Node };
type Module = { path: string; file: ts.SourceFile; kept: Map<string, ts.Node>; imports: Map<string, Import> };

// visit returns false to skip a node's children
const walk = (node: ts.Node, visit: (node: ts.Node) => boolean | void) => {
  if (visit(node) !== false) ts.forEachChild(node, (child) => walk(child, visit));
};
const memberName = (callee: ts.Expression) =>
  ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isElementAccessExpression(callee) && ts.isStringLiteralLike(callee.argumentExpression) ? callee.argumentExpression.text : undefined;
const functionOf = (node: ts.Node | undefined): ts.FunctionLikeDeclaration | undefined => {
  if (node && ts.isVariableDeclaration(node)) return functionOf(node.initializer);
  return node && (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node)) ? node : undefined;
};
const bound = (name: ts.BindingName): string[] => (ts.isIdentifier(name) ? [name.text] : name.elements.flatMap((e) => (ts.isOmittedExpression(e) ? [] : bound(e.name))));
const isParameter = (id: ts.Identifier) => {
  for (let n: ts.Node | undefined = id.parent; n; n = n.parent) if (ts.isFunctionLike(n) && n.parameters.some((p) => bound(p.name).includes(id.text))) return true;
  return false;
};
// a name used as a value: not a property's or a declaration's own name, and not a type
const isReference = (id: ts.Identifier) => {
  const p = id.parent;
  if (ts.isTypeReferenceNode(p) || ts.isTypeQueryNode(p) || ts.isQualifiedName(p) || ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) return false;
  if (ts.isPropertyAccessExpression(p)) return p.expression === id;
  return !((ts.isPropertyAssignment(p) || ts.isVariableDeclaration(p) || ts.isFunctionDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p)) && p.name === id);
};

// Every call in an editor spec (at `path`), and in the helpers it reads, that is not on the lists, as "line N: why" (a helper's with its path).
export function scriptedInput(source: string, path = `${E2E}/plant.editor.spec.ts`, read: Read = fromDisk): string[] {
  const found: string[] = [];
  const modules = new Map<string, Module | null>();
  const scanned = new Set<ts.Node>();
  const checked = new Set<string>();
  const at = (mod: Module, node: ts.Node, why: string) =>
    found.push(`${mod.path === path ? "" : `${mod.path} `}line ${mod.file.getLineAndCharacterOfPosition(node.getStart(mod.file)).line + 1}: ${why}`);

  const load = (p: string, text = read(p)): Module | null => {
    if (modules.has(p)) return modules.get(p)!;
    if (text === undefined) return modules.set(p, null).get(p)!;
    const file = ts.createSourceFile(p, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const mod: Module = { path: p, file, kept: new Map(), imports: new Map() };
    walk(file, (n) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) mod.kept.set(n.name.text, n.initializer);
      if (ts.isFunctionDeclaration(n) && n.name) mod.kept.set(n.name.text, n);
    });
    for (const s of file.statements) {
      if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier) || !s.importClause) continue;
      const from = s.moduleSpecifier.text;
      const clause = s.importClause;
      if (clause.name) mod.imports.set(clause.name.text, { from, name: "default", typeOnly: clause.isTypeOnly, node: clause });
      if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) mod.imports.set(clause.namedBindings.name.text, { from, name: "*", typeOnly: clause.isTypeOnly, node: clause.namedBindings });
      if (clause.namedBindings && ts.isNamedImports(clause.namedBindings))
        for (const e of clause.namedBindings.elements) mod.imports.set(e.name.text, { from, name: (e.propertyName ?? e.name).text, typeOnly: clause.isTypeOnly || e.isTypeOnly, node: e });
    }
    modules.set(p, mod);
    return mod;
  };
  const resolve = (fromPath: string, spec: string): Module | null => {
    const base = posix.join(posix.dirname(fromPath), spec);
    for (const p of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
      const mod = load(p);
      if (mod) return mod;
    }
    return null;
  };
  // where a module declares a name (following a re-export), or "type" for a type
  const declaration = (mod: Module, name: string, depth = 0): { mod: Module; node: ts.Node } | "type" | undefined => {
    for (const s of mod.file.statements) {
      if ((ts.isTypeAliasDeclaration(s) || ts.isInterfaceDeclaration(s)) && s.name.text === name) return "type";
      if (ts.isFunctionDeclaration(s) && s.name?.text === name) return { mod, node: s };
      if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name) return { mod, node: d };
      if (ts.isExportDeclaration(s) && s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier) && s.exportClause && ts.isNamedExports(s.exportClause) && depth < 3) {
        const e = s.exportClause.elements.find((x) => x.name.text === name);
        const next = e && resolve(mod.path, s.moduleSpecifier.text);
        if (e) return next ? declaration(next, (e.propertyName ?? e.name).text, depth + 1) : undefined;
      }
    }
    return undefined;
  };

  // An import used in `mod`: by the spec (every import is checked), as a call, or as a value in a helper (a value need not be listed: it is
  // read, and a function among them must be)
  const checkImport = (mod: Module, imp: Import, node: ts.Node, how: "import" | "call" | "value") => {
    const key = `${mod.path}|${imp.from}|${imp.name}`;
    if (imp.typeOnly || checked.has(key)) return;
    checked.add(key);
    if (imp.name === "*") return at(mod, node, `a namespace import of "${imp.from}": import each name, so each is checked`);
    if (!imp.from.startsWith(".")) {
      if (!(MODULES[imp.from] ?? []).includes(imp.name)) at(mod, node, `${imp.name} from "${imp.from}" is not on the list of packages an editor spec may use (MODULES in this check)`);
      return;
    }
    const kind = IMPORTS[imp.name];
    if (kind === "sign-in") return;
    if (!kind && how !== "value") {
      return at(mod, node, `${imp.name} from "${imp.from}" is not on the list of helpers an editor spec may use (IMPORTS in this check): add it there, where a reviewer sees it`);
    }
    const target = resolve(mod.path, imp.from);
    const decl = target && declaration(target, imp.name);
    if (decl === "type") return;
    if (!decl) return at(mod, node, `${imp.name} from "${imp.from}" was not found, so it cannot be read`);
    const fn = functionOf(decl.node);
    if (kind === "data") {
      if (!fn) return at(mod, node, `${imp.name} is listed as data, but it is not a function`);
      for (const p of fn.parameters) {
        const type = p.type?.getText(decl.mod.file);
        if (type === undefined || PAGE_TYPES.test(type)) at(mod, node, `${imp.name} is listed as data, which never gets the page, but its parameter ${p.name.getText(decl.mod.file)} ${type === undefined ? "has no type" : `is ${type}`}`);
      }
      return;
    }
    if (!kind && fn) return at(mod, node, `${imp.name} from "${imp.from}" is a function that is not on the list of helpers (IMPORTS in this check)`);
    scan(decl.mod, decl.node);
  };

  // a script that runs in the page: it may only read
  const pageScript = (mod: Module, fn: ts.Node) => {
    const own = new Set<string>();
    walk(fn, (n) => {
      if (ts.isParameter(n) || ts.isVariableDeclaration(n)) bound(n.name).forEach((name) => own.add(name));
      if (ts.isFunctionDeclaration(n) && n.name) own.add(n.name.text);
    });
    walk(fn, (n) => {
      if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
        at(mod, n, "a page script assigns: it may only read the page (type with page.keyboard, act with the mouse)");
      } else if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)) {
        at(mod, n, "a page script changes a value with ++ or --: it may only read the page");
      } else if (ts.isDeleteExpression(n)) {
        at(mod, n, "a page script deletes: it may only read the page");
      } else if (ts.isNewExpression(n)) {
        at(mod, n, "a page script makes something with new (an event, a DataTransfer): it may only read the page");
      } else if (ts.isTaggedTemplateExpression(n)) {
        at(mod, n, "a page script calls a template's tag: it may only read the page");
      } else if (ts.isCallExpression(n)) {
        const callee = n.expression;
        const name = ts.isIdentifier(callee) ? callee.text : memberName(callee);
        if (ts.isIdentifier(callee) ? !own.has(callee.text) : !PAGE_READS.has(name ?? "")) {
          at(mod, n, `a page script calls ${name ?? "a computed name"}(): it may only read the page, with its own functions and ${[...PAGE_READS].join(", ")}`);
        }
      }
    });
  };

  // a node's words with every kept name it uses written out (three levels: a locator made from another)
  const spelled = (mod: Module, node: ts.Node, depth = 0): string => {
    let words = node.getText(mod.file);
    if (depth < 3)
      walk(node, (n) => {
        if (ts.isIdentifier(n) && mod.kept.has(n.text) && mod.kept.get(n.text) !== node) words += `\n${spelled(mod, mod.kept.get(n.text)!, depth + 1)}`;
      });
    return words;
  };

  const call = (mod: Module, n: ts.CallExpression, inSpec: boolean) => {
    const callee = n.expression;
    if (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) {
      const method = memberName(callee);
      if (method === undefined) return at(mod, n, "a method called by a computed name: call it by its name");
      if (method === "type") {
        const receiver = callee.expression;
        const held = ts.isIdentifier(receiver) ? mod.kept.get(receiver.text) : receiver;
        if (!(held && ts.isPropertyAccessExpression(held) && held.name.text === "keyboard")) at(mod, n, "type() on a locator puts its text in for you: click the field and type with page.keyboard");
        return;
      }
      if (method === "setInputFiles") {
        // page.setInputFiles(selector, files) names its input first; locator.setInputFiles(files) is the locator's
        const first = n.arguments[0];
        const target = n.arguments.length > 1 && first && ts.isStringLiteralLike(first) ? first : callee.expression;
        if (!FILE_INPUT.test(spelled(mod, target))) at(mod, n, 'setInputFiles() on something not shown to be a file input: name it input[type="file"], or click the picker and use the filechooser\'s setFiles()');
        return;
      }
      if (!METHODS.has(method)) at(mod, n, WHY[method] ?? `${method}() is not on the list of real input, reads and assertions (METHODS in this check)`);
      return;
    }
    if (ts.isIdentifier(callee)) {
      const name = callee.text;
      if (functionOf(mod.kept.get(name))) {
        if (!inSpec) scan(mod, mod.kept.get(name)!); // the spec's own functions are read with the rest of the file
        return;
      }
      if (isParameter(callee) || GLOBALS.has(name)) return;
      const imp = mod.imports.get(name);
      if (imp) return checkImport(mod, imp, n, "call");
      return at(mod, n, `${name}() is not a function written in this file, an import on a list, or one of ${[...GLOBALS].join(", ")}`);
    }
    at(mod, n, "a call of an expression (a dynamic import, a function a call returned): call a function or a method by its name");
  };

  // a spec's whole file, or a helper's declaration, by the rules
  const scan = (mod: Module, root: ts.Node) => {
    if (scanned.has(root)) return;
    scanned.add(root);
    const inSpec = mod.path === path;
    // the page scripts, each read by its own rules
    const scripts = new Set<ts.Node>();
    walk(root, (n) => {
      if (!ts.isCallExpression(n) || !IN_PAGE.has(memberName(n.expression) ?? "")) return;
      const arg = n.arguments[0];
      const fn = arg && (functionOf(arg) ?? (ts.isIdentifier(arg) ? functionOf(mod.kept.get(arg.text)) : undefined));
      if (fn) scripts.add(fn);
      else at(mod, arg ?? n, "a page script must be a function written in this file that only reads the page (a string, a template or a script held elsewhere is not read here)");
    });
    scripts.forEach((fn) => pageScript(mod, fn));
    walk(root, (n) => {
      if (scripts.has(n)) return false;
      if (ts.isCallExpression(n)) call(mod, n, inSpec);
      else if (ts.isNewExpression(n)) {
        const made = n.expression.getText(mod.file);
        if (!CONSTRUCTORS.has(made)) at(mod, n, `new ${made}() is not on the list (CONSTRUCTORS in this check): an event or a DataTransfer made by script is not real input`);
      } else if (ts.isTaggedTemplateExpression(n)) at(mod, n, "a tagged template calls its tag: call a function by its name");
      else if (!inSpec && ts.isIdentifier(n) && isReference(n)) {
        // a helper's own function or an import, passed on as a value, is read too
        const imp = mod.imports.get(n.text);
        if (imp) checkImport(mod, imp, n, "value");
        else if (functionOf(mod.kept.get(n.text))) scan(mod, mod.kept.get(n.text)!);
      }
    });
  };

  const spec = load(path, source)!;
  for (const imp of spec.imports.values()) checkImport(spec, imp, imp.node, "import");
  for (const s of spec.file.statements) if (ts.isImportDeclaration(s) && !s.importClause) at(spec, s, "an import for its side effects: import names, so each is checked");
  scan(spec, spec.file);
  return found;
}

// tests/e2e and its folders, every *.editor.spec.ts
function editorSpecs(dir = E2E): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = posix.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name.startsWith(".") ? [] : editorSpecs(path);
    return entry.name.endsWith(".editor.spec.ts") ? [path] : [];
  });
}

test("every editor spec drives the page with the mouse and page.keyboard only", () => {
  const specs = editorSpecs();
  expect(specs.length).toBeGreaterThan(0);
  const problems = Object.fromEntries(specs.map((path) => [path, scriptedInput(readFileSync(path, "utf8"), path)] as const).filter(([, found]) => found.length > 0));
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
    ["a page script with its own function", `await page.waitForFunction(() => { const on = (el: Element) => el.matches(":focus"); return [...document.querySelectorAll("button")].some(on); });`],
    ["the helpers on the list, read from their files", `import { hydrated, loginWithMfa, PAGE_LOAD_MS, PDF, type Credentials } from "./helpers";
import { signedUp } from "./users";
await hydrated(page);`],
    ["a type from any module", `import type { Page } from "@playwright/test";
import type { Thing } from "./anything";`],
    ["words in comments and strings", `// never fill() the box or dispatchEvent\nconst words = "fill it in, then type";`],
  ])("lets %s through", (_, source) => {
    expect(scriptedInput(source)).toEqual([]);
  });
});
