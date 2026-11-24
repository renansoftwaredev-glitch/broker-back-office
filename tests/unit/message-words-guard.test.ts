import { globSync, readFileSync } from "node:fs";
import ts from "typescript";
import { expect, test } from "vitest";

// C600 (rulings EN994, EN999 M5): members read messages on every column but subject and body, and conversations on every column but
// preview (column grants); the words come only through message_texts (withTexts) and conversation_previews (conversation_list). The
// generated types still name the three columns, so a new `.from("messages").select("body")` passes typecheck and fails with 42501 at run
// time. This guard refuses any PostgREST select of them in src (a nested `messages(body)` too, and `*`). The server's own reads go through
// scopedDb's `db.select(table, columns)`, which is not a `.from(...).select(...)` chain.
// AIO-1 C610: and scheduled_messages on every column but subject, body and amounts_kept (scheduled_message_texts, withTexts' reader)
const HIDDEN: Record<string, readonly string[]> = { messages: ["subject", "body", "*"], conversations: ["preview", "*"], scheduled_messages: ["subject", "body", "amounts_kept", "*"] };

// The column names of a PostgREST select list's top level: "id, x:body, contacts(name)" gives id, body, contacts(...)
function columns(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let word = "";
  for (const ch of list) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(word);
      word = "";
    } else word += ch;
  }
  out.push(word);
  return out.map((c) => c.trim().replace(/^[^:(]*:(?!:)/, "").replace(/::.*$/, "").replace(/\([\s\S]*$/, "").trim()).filter(Boolean);
}

// What a select list reads of the hidden columns, at its top level for `table` and in any nested messages(...) or conversations(...)
function hiddenIn(table: string | null, list: string): string[] {
  const found = table && HIDDEN[table] ? columns(list).filter((c) => HIDDEN[table]!.includes(c)).map((c) => `${table}.${c}`) : [];
  for (const nested of list.matchAll(/\b(scheduled_messages|messages|conversations)(?:![\w]+)?\s*\(([^()]*)\)/g)) {
    found.push(...columns(nested[2]!).filter((c) => HIDDEN[nested[1]!]!.includes(c)).map((c) => `${nested[1]}.${c}`));
  }
  return found;
}

// Each `.from("<table>").select(<list>)` (and any select list naming a nested messages or conversations) of one file that reads a hidden
// column, or a select whose list is not a literal on one of the two tables
function hiddenSelects(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "select") {
      const target = node.expression.expression;
      const from =
        ts.isCallExpression(target) && ts.isPropertyAccessExpression(target.expression) && target.expression.name.text === "from" && target.arguments[0] && ts.isStringLiteralLike(target.arguments[0])
          ? target.arguments[0].text
          : null;
      const arg = node.arguments[0];
      const line = source.getLineAndCharacterOfPosition(node.expression.name.getStart()).line + 1; // the .select
      if (arg && ts.isStringLiteralLike(arg)) {
        for (const column of hiddenIn(from, arg.text)) found.push(`${file}:${line}: ${column}`);
      } else if (from && HIDDEN[from]) found.push(`${file}:${line}: ${from} select without a literal list`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

test("no PostgREST select in src reads messages.subject, messages.body, conversations.preview or a scheduled message's words", () => {
  const files = globSync("src/**/*.{ts,tsx}").filter((f) => !f.endsWith("database.types.ts"));
  expect(files.length).toBeGreaterThan(100);
  expect(files.flatMap((f) => hiddenSelects(f.replace(/\\/g, "/"), readFileSync(f, "utf8")))).toEqual([]);
}, 30_000); // reads every src file, as admin-client-guard's scans do: 4 s alone after the grant merge, past the 5 s default in a full run

test("the guard catches what it must", () => {
  const caught = (code: string) => hiddenSelects("x.ts", code);
  expect(caught(`supabase.from("messages").select("id, body")`)).toEqual(["x.ts:1: messages.body"]);
  expect(caught(`supabase.from("messages").select("id, words:subject")`)).toEqual(["x.ts:1: messages.subject"]);
  expect(caught(`supabase\n  .from("messages")\n  .select("*")\n  .eq("id", 1)`)).toEqual(["x.ts:3: messages.*"]);
  expect(caught("supabase.from('conversations').select(`id, preview`)")).toEqual(["x.ts:1: conversations.preview"]);
  expect(caught(`supabase.from("contacts").select("id, messages(id, body), conversations!inner(preview)")`)).toEqual(["x.ts:1: messages.body", "x.ts:1: conversations.preview"]);
  expect(caught(`const cols = "body"; supabase.from("messages").select(cols)`)).toEqual(["x.ts:1: messages select without a literal list"]);
  // what is allowed: other columns, other tables' own columns of the same name, the server's scopedDb reads, the readers
  expect(caught(`supabase.from("messages").select("id, status, body_length:id")`)).toEqual([]);
  expect(caught(`supabase.from("conversation_notes").select("id, body")`)).toEqual([]);
  expect(caught(`supabase.from("scheduled_messages").select("id, subject, body")`)).toEqual(["x.ts:1: scheduled_messages.subject", "x.ts:1: scheduled_messages.body"]);
  expect(caught(`supabase.from("scheduled_messages").select("id, send_at")`)).toEqual([]);
  expect(caught(`db.select("messages", "id, body")`)).toEqual([]);
  expect(caught(`supabase.rpc("message_texts", { p_client_id: 1, p_ids: [1] })`)).toEqual([]);
});
