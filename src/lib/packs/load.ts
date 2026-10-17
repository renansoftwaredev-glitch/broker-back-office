import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { parseDefinition } from "@/lib/automation/definition";
import { neededConnectors } from "@/lib/automation/needs";
import { publishErrors } from "@/lib/automation/publish-check";
import { isStatusOnly } from "@/lib/automation/content";
import { byName, mergePack } from "./merge";
import { overlaySchema, packSchema, type PackDefinition, type PackSnippet, snippetsSchema, type WorkflowTemplate, workflowTemplatesSchema } from "./schema";

const jsonFiles = (dir: string): string[] => {
  try {
    return readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
};

// A base starts with the shared templates and saved replies; its own replace them by key (by name for a reply). A file, a workflows value
// that is not an object or a snippets value that is not a list is left as it is, for packSchema to refuse.
function withShared(raw: unknown, shared: Record<string, WorkflowTemplate>, sharedSnippets: PackSnippet[]): unknown {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return raw;
  let out = raw as Record<string, unknown>;
  const own = out.workflows;
  if (Object.keys(shared).length && (own === undefined || (typeof own === "object" && own !== null && !Array.isArray(own)))) {
    out = { ...out, workflows: { ...shared, ...(own as object | undefined) } };
  }
  const ownSnippets = out.snippets;
  if (sharedSnippets.length && (ownSnippets === undefined || Array.isArray(ownSnippets))) {
    out = { ...out, snippets: byName(sharedSnippets, (ownSnippets ?? []) as PackSnippet[]) };
  }
  return out;
}

// Task R4a-2: a status-only pack's customers get status texts only (F rule 14) and a funding offer never goes by text, so it ships no
// saved reply that can go by text (the shared ones are written for texts); an email-only one it may.
function noTextReplies(pack: PackDefinition): PackDefinition {
  if (!isStatusOnly(pack.key) || !pack.snippets) return pack;
  const { snippets, ...rest } = pack;
  const email = snippets.filter((s) => s.channel === "email");
  return email.length ? { ...rest, snippets: email } : rest;
}

// Engine Task 17: apply_pack installs every template as a published version 1, so each must pass what a publish checks (the strict parse,
// then the publish checks), reported at workflows.<key>.definition. Each gets `needs`, computed as a publish computes them
// (neededConnectors), never written by hand; apply_pack turns them into the client's providers as connectionProviders does (EN63).
function checkTemplates(pack: PackDefinition): PackDefinition {
  if (!pack.workflows) return pack;
  const problems: string[] = [];
  const workflows = Object.fromEntries(
    Object.entries(pack.workflows).map(([key, template]) => {
      const parsed = parseDefinition(template.definition, "strict");
      const errors = parsed.ok ? publishErrors(parsed.def) : parsed.errors;
      for (const e of errors) problems.push(`workflows.${key}.definition: ${e.code}${e.nodeId ? ` at ${e.nodeId}` : ""}: ${e.message}`);
      return [key, { ...template, needs: parsed.ok ? neededConnectors(parsed.def) : [] }];
    }),
  );
  if (problems.length) throw new Error(problems.join("\n"));
  return { ...pack, workflows };
}

// Reads packs/base/*.json and packs/overlays/*.json; returns the bases followed by each overlay merged onto its base.
export function loadAllPacks(rootDir: string = join(process.cwd(), "packs")): PackDefinition[] {
  const errors: string[] = [];
  const fail = (file: string, e: unknown) =>
    errors.push(`${file}: ${e instanceof z.ZodError ? z.prettifyError(e) : e instanceof Error ? e.message : String(e)}`);
  const read = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));

  const bases = new Map<string, PackDefinition>();
  const packs: PackDefinition[] = [];
  const seen = new Set<string>();
  const add = (pack: PackDefinition) => {
    const id = `${pack.key} v${pack.version}`;
    if (seen.has(id)) throw new Error(`duplicate pack ${id}`);
    seen.add(id);
    packs.push(pack);
  };

  // The universal workflow templates live in one file instead of a copy in every base (engine Task 17). No file: none.
  let shared: Record<string, WorkflowTemplate> = {};
  const sharedFile = join("shared", "workflows.json");
  try {
    shared = workflowTemplatesSchema.parse(read(join(rootDir, sharedFile)));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") fail(sharedFile, e);
  }
  // The shared saved replies (Task R4a-2), the same way. No file: none.
  let sharedSnippets: PackSnippet[] = [];
  const snippetsFile = join("shared", "snippets.json");
  try {
    sharedSnippets = snippetsSchema.parse(read(join(rootDir, snippetsFile)));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") fail(snippetsFile, e);
  }

  for (const name of jsonFiles(join(rootDir, "base"))) {
    const file = join("base", name);
    try {
      const pack = noTextReplies(checkTemplates(packSchema.parse(withShared(read(join(rootDir, file)), shared, sharedSnippets))));
      if (pack.key !== pack.archetype) throw new Error(`base pack key "${pack.key}" must equal its archetype "${pack.archetype}"`);
      bases.set(pack.key, pack);
      add(pack);
    } catch (e) {
      fail(file, e);
    }
  }

  for (const name of jsonFiles(join(rootDir, "overlays"))) {
    const file = join("overlays", name);
    try {
      const overlay = overlaySchema.parse(read(join(rootDir, file)));
      if (bases.has(overlay.key)) throw new Error(`overlay key "${overlay.key}" is already a base key`);
      const base = bases.get(overlay.base);
      if (!base) throw new Error(`unknown base "${overlay.base}"`);
      add(noTextReplies(checkTemplates(mergePack(base, overlay))));
    } catch (e) {
      fail(file, e);
    }
  }

  if (errors.length) throw new Error(`Invalid packs:\n${errors.join("\n")}`);
  return packs;
}
