import { expect, it } from "vitest";
import { type Ask, type Copy, parseCopies, releaseCopies, type Runner } from "../../../scripts/release-copies";

// Broker P0 Task 14: one release updates every broker copy in turn (its database, then its funding pack), and moves the release branch only
// after every copy succeeded. The runner and the prompts are stand-ins: nothing here reaches a database, git or the terminal.
const HOST = "aws-0-us-west-1.pooler.supabase.com";
const copy = (name: string): Copy => ({ name, projectRef: `${name}aaaaaaaaaaaaaaaaaaa`.slice(0, 20), poolerHost: HOST });
const PASSWORD = "p@ss/word";
const KEY = "service-key-value";

function harness(fail: string | null = null) {
  const calls: { label: string; args: string[]; env?: Record<string, string> }[] = [];
  const printed: string[] = [];
  const run: Runner = async (cmd, args, env) => {
    const target = env?.NEXT_PUBLIC_SUPABASE_URL ?? args.find((a) => a.startsWith("postgresql://")) ?? "";
    const name = /postgres\.([a-z]+?)a*:|https:\/\/([a-z]+?)a*\.supabase/.exec(target)?.slice(1).find(Boolean) ?? "";
    const label = args.includes("push") && args.includes("db") ? `db ${name}` : args.includes("scripts/seed-packs.ts") ? `packs ${name}` : `${cmd} ${args[0]}`;
    calls.push({ label, args, env });
    // a failing step answers with what a real tool might print: its own address, password included
    return label === fail ? { code: 1, output: `could not connect to ${args.join(" ")}` } : { code: 0, output: "ok" };
  };
  const ask: Ask = async (question, opts) => {
    expect(opts.secret).toBe(true);
    return question.includes("password") ? PASSWORD : KEY;
  };
  return { calls, printed, run, ask, print: (line: string) => printed.push(line) };
}

it("updates every copy, then moves the release branch", async () => {
  const h = harness();
  const result = await releaseCopies([copy("a"), copy("b")], h.run, h.ask, h.print);
  expect(h.calls.map((c) => c.label)).toEqual(["db a", "packs a", "db b", "packs b", "git push"]);
  expect(result).toEqual({ updated: ["a", "b"], failed: null, notStarted: [], branchMoved: true });
  expect(h.calls.at(-1)!.args).toEqual(["push", "origin", "HEAD:refs/heads/release"]);
  // each tool runs through node itself: no shell, and no .cmd shim on Windows
  expect(h.calls[0]!.args.slice(0, 4)).toEqual(["node_modules/supabase/dist/supabase.js", "db", "push", "--db-url"]);
  expect(h.calls[1]!.args).toEqual(["node_modules/tsx/dist/cli.mjs", "scripts/seed-packs.ts", "--only", "funding"]);
  expect(h.calls[1]!.env).toEqual({ NEXT_PUBLIC_SUPABASE_URL: "https://aaaaaaaaaaaaaaaaaaaa.supabase.co", SUPABASE_SERVICE_ROLE_KEY: KEY });
});

it("stops at the first failure and leaves the branch", async () => {
  const h = harness("db b");
  const result = await releaseCopies([copy("a"), copy("b"), copy("c")], h.run, h.ask, h.print);
  expect(result).toEqual({ updated: ["a"], failed: "b", notStarted: ["c"], branchMoved: false });
  expect(h.calls.some((c) => c.label === "git push" || c.label === "packs b")).toBe(false);
});

it("encodes a password with special characters", async () => {
  const h = harness();
  await releaseCopies([copy("a")], h.run, h.ask, h.print);
  const dbUrl = h.calls[0]!.args.find((a) => a.startsWith("postgresql://"))!;
  expect(dbUrl).toBe(`postgresql://postgres.aaaaaaaaaaaaaaaaaaaa:p%40ss%2Fword@${HOST}:5432/postgres`);
});

it("rejects a duplicate name, a bad name, a bad ref and a host that is not Supabase's pooler", () => {
  expect(parseCopies([{ name: "acme", projectRef: "abcdefghijklmnopqrst", poolerHost: HOST }])).toEqual([{ name: "acme", projectRef: "abcdefghijklmnopqrst", poolerHost: HOST }]);
  expect(() => parseCopies([{ name: "a", projectRef: "x", poolerHost: HOST }])).toThrow();
  expect(() => parseCopies([copy("ab"), copy("ab")])).toThrow(/duplicate/);
  expect(() => parseCopies([{ ...copy("ab"), name: "Acme Funding" }])).toThrow();
  expect(() => parseCopies([{ ...copy("ab"), poolerHost: "evil.example.com" }])).toThrow();
  expect(() => parseCopies({ name: "ab" })).toThrow();
});

it("never prints a secret, even from a failing step's own output", async () => {
  for (const fail of ["db b", "packs a", null]) {
    const h = harness(fail);
    await releaseCopies([copy("a"), copy("b")], h.run, h.ask, h.print);
    const printed = h.printed.join("\n");
    expect(printed, String(fail)).not.toContain(PASSWORD);
    expect(printed, String(fail)).not.toContain("p%40ss%2Fword");
    expect(printed, String(fail)).not.toContain(KEY);
  }
});
