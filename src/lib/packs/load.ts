import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { parseDefinition } from "@/lib/automation/definition";
import { neededConnectors } from "@/lib/automation/needs";
import { publishErrors } from "@/lib/automation/publish-check";
import { mergePack } from "./merge";
import { overlaySchema, packSchema, type PackDefinition, type WorkflowTemplate, workflowTemplatesSchema } from "./schema";

const jsonFiles = (dir: string): string[] => {
  try {
    return readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
};

// A base starts with the shared templates; its own replace them by key. A file or a workflows value that is not an object is left as it
// is, for packSchema to refuse.
function withShared(raw: unknown, shared: Record<string, WorkflowTemplate>): unknown {
  if (!Object.keys(shared).length || typeof raw !== "object" || raw === null || Array.isArray(raw)) return raw;
  const own = (raw as { workflows?: unknown }).workflows;
  if (own !== undefined && (typeof own !== "object" || own === null || Array.isArray(own))) return raw;
  return { ...raw, workflows: { ...shared, ...own } };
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

  for (const name of jsonFiles(join(rootDir, "base"))) {
    const file = join("base", name);
    try {
      const pack = checkTemplates(packSchema.parse(withShared(read(join(rootDir, file)), shared)));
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
      add(checkTemplates(mergePack(base, overlay)));
    } catch (e) {
      fail(file, e);
    }
  }

  if (errors.length) throw new Error(`Invalid packs:\n${errors.join("\n")}`);
  return packs;
}
