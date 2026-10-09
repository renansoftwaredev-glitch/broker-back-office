// Pack ROI formulas: numbers, input names, + - * / and parentheses, nothing else. A small recursive-descent parser and a
// tree walker, so no code is ever built from a string. The input is pack data and, in the browser, slider values, so it is
// bounded: source length, token count and parenthesis depth are capped, and the walker's depth never exceeds the token count.
// Results are plain doubles. Rounding to dollars or cents is the caller's job and happens once, at the end.

const MAX_SOURCE_LENGTH = 500;
const MAX_TOKENS = 100;
const MAX_DEPTH = 10;

export class FormulaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FormulaError";
  }
}

type Op = "+" | "-" | "*" | "/";
type FormulaNode =
  | { kind: "number"; text: string; value: number }
  | { kind: "name"; name: string }
  | { kind: "binary"; op: Op; left: FormulaNode; right: FormulaNode }
  | { kind: "group"; inner: FormulaNode };

export type Formula = { source: string; names: string[]; root: FormulaNode };

type Token = { kind: "number" | "name" | "op" | "(" | ")" | "end"; text: string; pos: number };

// Printable ASCII is quoted as written. Anything else (controls, zero-width and non-breaking spaces, line separators, any
// non-ASCII character) is shown as its code point, so an invisible character in pack data can be seen in the error.
function describeChar(code: number): string {
  return code > 0x20 && code < 0x7f ? JSON.stringify(String.fromCodePoint(code)) : `U+${code.toString(16).toUpperCase().padStart(4, "0")}`;
}

function tokenize(source: string): Token[] {
  // Groups: whitespace (space, tab, CR, LF only), number, name, operator, parenthesis.
  const piece = /([ \t\r\n]+)|(\d+(?:\.\d+)?)|([a-z][a-z0-9_]*)|([-+*/])|([()])/y;
  const tokens: Token[] = [];
  let at = 0;
  while (at < source.length) {
    piece.lastIndex = at;
    const m = piece.exec(source);
    if (!m) throw new FormulaError(`Unexpected character ${describeChar(source.codePointAt(at)!)} at position ${at}`);
    if (!m[1]) {
      if (tokens.length >= MAX_TOKENS) throw new FormulaError(`Formula has too many tokens (the limit is ${MAX_TOKENS})`);
      tokens.push({ kind: m[2] ? "number" : m[3] ? "name" : m[4] ? "op" : (m[5] as "(" | ")"), text: m[0], pos: at });
    }
    at += m[0].length;
  }
  tokens.push({ kind: "end", text: "", pos: source.length });
  return tokens;
}

export function parseFormula(source: string): Formula {
  if (typeof source !== "string") throw new FormulaError("Formula must be text");
  if (source.length > MAX_SOURCE_LENGTH) throw new FormulaError(`Formula is too long (the limit is ${MAX_SOURCE_LENGTH} characters)`);
  const tokens = tokenize(source);
  if (tokens.length === 1) throw new FormulaError("Formula is empty");

  const names = new Set<string>();
  let p = 0;
  let depth = 0;
  const peek = () => tokens[p]!;
  const fail = (t: Token, expected: string): never => {
    throw new FormulaError(
      t.kind === "end" ? `Formula ends at position ${t.pos} where ${expected} is expected` : `Unexpected "${t.text}" at position ${t.pos}, expected ${expected}`,
    );
  };

  function factor(): FormulaNode {
    const t = tokens[p++]!;
    if (t.kind === "number") {
      const value = Number(t.text);
      if (!Number.isFinite(value)) throw new FormulaError(`The number at position ${t.pos} is too large`);
      return { kind: "number", text: t.text, value };
    }
    if (t.kind === "name") {
      names.add(t.text);
      return { kind: "name", name: t.text };
    }
    if (t.kind === "(") {
      if (++depth > MAX_DEPTH) throw new FormulaError(`Parentheses at position ${t.pos} are nested too deeply (the limit is ${MAX_DEPTH})`);
      const inner = expr();
      if (peek().kind !== ")") fail(peek(), '")"');
      p++;
      depth--;
      return { kind: "group", inner };
    }
    return fail(t, 'a number, a name or "("');
  }

  function term(): FormulaNode {
    let left = factor();
    while (peek().kind === "op" && (peek().text === "*" || peek().text === "/")) {
      const op = tokens[p++]!.text as Op;
      left = { kind: "binary", op, left, right: factor() };
    }
    return left;
  }

  function expr(): FormulaNode {
    let left = term();
    while (peek().kind === "op" && (peek().text === "+" || peek().text === "-")) {
      const op = tokens[p++]!.text as Op;
      left = { kind: "binary", op, left, right: term() };
    }
    return left;
  }

  const root = expr();
  if (peek().kind !== "end") fail(peek(), "an operator or the end of the formula");
  return { source, names: Array.from(names), root };
}

export type Evaluation =
  | { ok: true; value: number }
  | { ok: false; reason: "missing"; key: string }
  | { ok: false; reason: "zero_division" }
  | { ok: false; reason: "overflow" };

type Step = number | "zero_division" | "overflow";

function walk(node: FormulaNode, known: ReadonlyMap<string, number>): Step {
  switch (node.kind) {
    case "number":
      return node.value;
    case "name":
      return known.get(node.name)!;
    case "group":
      return walk(node.inner, known);
    case "binary": {
      const l = walk(node.left, known);
      if (typeof l === "string") return l;
      const r = walk(node.right, known);
      if (typeof r === "string") return r;
      if (node.op === "/" && r === 0) return "zero_division";
      const v = node.op === "+" ? l + r : node.op === "-" ? l - r : node.op === "*" ? l * r : l / r;
      return Number.isFinite(v) ? v : "overflow";
    }
  }
}

export function evaluateFormula(formula: Formula, values: Readonly<Record<string, number | null | undefined>>): Evaluation {
  // Missing inputs come first, in first-use order, so the caller is told what to fill in before any arithmetic can fail.
  const known = new Map<string, number>();
  for (const key of formula.names) {
    const v = values != null && Object.hasOwn(values, key) ? values[key] : undefined;
    if (typeof v !== "number" || !Number.isFinite(v)) return { ok: false, reason: "missing", key };
    known.set(key, v);
  }
  const result = walk(formula.root, known);
  if (typeof result === "string") return { ok: false, reason: result };
  return { ok: true, value: result === 0 ? 0 : result }; // never -0
}

const SYMBOL: Record<Op, string> = { "+": " + ", "-": " − ", "*": " × ", "/": " ÷ " };

export function renderFormula(formula: Formula, show: (key: string) => string): string {
  const print = (node: FormulaNode): string => {
    switch (node.kind) {
      case "number":
        return node.text;
      case "name":
        return show(node.name);
      case "group":
        return `(${print(node.inner)})`;
      case "binary":
        return print(node.left) + SYMBOL[node.op] + print(node.right);
    }
  };
  return print(formula.root);
}
