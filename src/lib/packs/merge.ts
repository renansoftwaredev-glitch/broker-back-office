import { z } from "zod";
import { packSchema, type PackDefinition, type PackOverlay } from "./schema";

// Overlay items replace base items with the same key (keeping the base position); new ones are appended.
function byKey<T extends { key: string }>(base: T[], overlay: T[] = []): T[] {
  const merged = new Map(base.map((x) => [x.key, x]));
  for (const x of overlay) merged.set(x.key, x);
  return [...merged.values()];
}

const union = (a: string[], b: string[] = []) => [...new Set([...a, ...b])];

export function mergePack(base: PackDefinition, overlay: PackOverlay): PackDefinition {
  if (overlay.base !== base.key) {
    throw new Error(`Overlay ${overlay.key} targets base "${overlay.base}", not "${base.key}"`);
  }
  const merged = {
    key: overlay.key,
    version: overlay.version,
    name: overlay.name,
    archetype: base.archetype,
    pipelines: byKey(base.pipelines, overlay.pipelines),
    // Fields are concatenated, not replaced: a clash is rejected by packSchema as a duplicate field key.
    fields: [...base.fields, ...(overlay.fields ?? [])],
    tags: union(base.tags, overlay.tags),
    segments: byKey(base.segments, overlay.segments),
    compliance_flags: union(base.compliance_flags, overlay.compliance_flags),
    extensions: { ...base.extensions, ...overlay.extensions },
  };
  const result = packSchema.safeParse(merged);
  if (!result.success) throw new Error(`Invalid merged pack ${overlay.key}:\n${z.prettifyError(result.error)}`);
  return result.data;
}
