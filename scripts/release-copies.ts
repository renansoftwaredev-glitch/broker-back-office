// Usage: npm run release:copies   (reads ops/copies.json; asks for each copy's database password and service role key, never echoed)
// Broker P0 Task 14: one release updates every broker copy in turn: its database (supabase db push, through the copy's session pooler),
// then its funding pack (seed:packs --only funding). It stops at the first copy that fails, and moves the release branch (git push origin
// HEAD:refs/heads/release, which Vercel deploys) only after every copy succeeded. Passwords and keys are typed at the prompt, live in memory
// for one copy, and never reach the output: a failing tool's own output is printed with them hidden.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

export type Copy = { name: string; projectRef: string; poolerHost: string };
export type Runner = (cmd: string, args: string[], env?: Record<string, string>) => Promise<{ code: number; output: string }>;
export type Ask = (question: string, opts: { secret: boolean }) => Promise<string>;
export type Release = { updated: string[]; failed: string | null; notStarted: string[]; branchMoved: boolean };

/** ops/copies.json, checked: a list of copies with a short name, a 20-letter project ref and the project's session pooler host. */
export function parseCopies(json: unknown): Copy[] {
  if (!Array.isArray(json)) throw new Error("ops/copies.json must be a list of copies");
  const seen = new Set<string>();
  return json.map((entry: unknown, i) => {
    const c = (entry ?? {}) as Partial<Record<keyof Copy, unknown>>;
    const at = `copy ${i + 1}`;
    if (typeof c.name !== "string" || !/^[a-z0-9-]{2,40}$/.test(c.name)) throw new Error(`${at}: name must be 2 to 40 lower-case letters, digits or dashes`);
    if (seen.has(c.name)) throw new Error(`${at}: duplicate name ${c.name}`);
    seen.add(c.name);
    if (typeof c.projectRef !== "string" || !/^[a-z]{20}$/.test(c.projectRef)) throw new Error(`${at} (${c.name}): projectRef must be the project's 20-letter ref`);
    if (typeof c.poolerHost !== "string" || !/^[a-z0-9.-]+\.pooler\.supabase\.com$/.test(c.poolerHost)) {
      throw new Error(`${at} (${c.name}): poolerHost must be the project's session pooler host, ending in .pooler.supabase.com`);
    }
    return { name: c.name, projectRef: c.projectRef, poolerHost: c.poolerHost };
  });
}

const hide = (text: string, secrets: string[]) => secrets.filter((s) => s.length > 0).reduce((out, secret) => out.replaceAll(secret, "[hidden]"), text);

/** Every copy in order, stopping at the first failure; the release branch moves only after all of them. */
export async function releaseCopies(copies: Copy[], run: Runner, ask: Ask, print: (line: string) => void = console.log): Promise<Release> {
  const updated: string[] = [];
  for (const [i, copy] of copies.entries()) {
    const password = await ask(`Database password for ${copy.name}: `, { secret: true });
    const serviceKey = await ask(`Service role key for ${copy.name}: `, { secret: true });
    const secrets = [password, encodeURIComponent(password), serviceKey];
    const dbUrl = `postgresql://postgres.${copy.projectRef}:${encodeURIComponent(password)}@${copy.poolerHost}:5432/postgres`;
    const steps: { what: string; args: string[]; env?: Record<string, string> }[] = [
      { what: "database", args: ["node_modules/supabase/dist/supabase.js", "db", "push", "--db-url", dbUrl] },
      {
        what: "funding pack",
        args: ["node_modules/tsx/dist/cli.mjs", "scripts/seed-packs.ts", "--only", "funding"],
        env: { NEXT_PUBLIC_SUPABASE_URL: `https://${copy.projectRef}.supabase.co`, SUPABASE_SERVICE_ROLE_KEY: serviceKey },
      },
    ];
    for (const step of steps) {
      print(`${copy.name}: ${step.what}`);
      const { code, output } = await run(process.execPath, step.args, step.env);
      if (code !== 0) {
        print(hide(output, secrets));
        return { updated, failed: copy.name, notStarted: copies.slice(i + 1).map((c) => c.name), branchMoved: false };
      }
    }
    updated.push(copy.name);
  }
  const pushed = await run("git", ["push", "origin", "HEAD:refs/heads/release"]);
  if (pushed.code !== 0) print(pushed.output);
  return { updated, failed: null, notStarted: [], branchMoved: pushed.code === 0 };
}

/** The one-line summary the CLI prints. */
export const summary = (r: Release): string[] => [
  `Updated: ${r.updated.join(", ") || "none"}. Failed: ${r.failed ?? "none"}. Not started: ${r.notStarted.join(", ") || "none"}.`,
  r.branchMoved ? "Release branch moved." : "Release branch not moved.",
];

// A command run with no shell; its output (stdout and stderr together) comes back for the caller to print, never straight to the terminal.
const spawnRunner: Runner = (cmd, args, env) =>
  new Promise((resolve) => {
    const child = spawn(cmd, args, { shell: false, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", (error) => resolve({ code: 1, output: error.message }));
    child.on("close", (code) => resolve({ code: code ?? 1, output }));
  });

// A prompt that echoes nothing of what is typed after the question.
const terminalAsk: Ask = (question) =>
  new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let asked = false;
    const write = (rl as unknown as { _writeToOutput: (text: string) => void })._writeToOutput.bind(rl);
    (rl as unknown as { _writeToOutput: (text: string) => void })._writeToOutput = (text) => {
      if (!asked) write(text); // the question itself
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer.trim());
    });
    asked = true;
  });

async function main() {
  const copies = parseCopies(JSON.parse(readFileSync("ops/copies.json", "utf8")));
  if (copies.length === 0) throw new Error("ops/copies.json lists no copy");
  const result = await releaseCopies(copies, spawnRunner, terminalAsk);
  for (const line of summary(result)) console.log(line);
  process.exit(result.branchMoved ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
