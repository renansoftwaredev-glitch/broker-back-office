import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { mergePack } from "./merge";
import { overlaySchema, packSchema, type PackDefinition } from "./schema";

const jsonFiles = (dir: string): string[] => {
  try {
    return readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
};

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

  for (const name of jsonFiles(join(rootDir, "base"))) {
    const file = join("base", name);
    try {
      const pack = packSchema.parse(read(join(rootDir, file)));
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
      add(mergePack(base, overlay));
    } catch (e) {
      fail(file, e);
    }
  }

  if (errors.length) throw new Error(`Invalid packs:\n${errors.join("\n")}`);
  return packs;
}
