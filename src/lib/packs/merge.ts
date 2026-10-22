import { z } from "zod";
import { packSchema, type PackDefinition, type PackOverlay } from "./schema";

// Overlay items replace base items with the same key (keeping the base position); new ones are appended.
function byKey<T extends { key: string }>(base: T[], overlay: T[] = []): T[] {
  const merged = new Map(base.map((x) => [x.key, x]));
  for (const x of overlay) merged.set(x.key, x);
  return [...merged.values()];
}

export const byName = <T extends { name: string }>(base: T[], over: T[] = []): T[] => [...new Map([...base, ...over].map((x) => [x.name, x])).values()];

const union = (a: string[], b: string[] = []) => [...new Set([...a, ...b])];

export function mergePack(base: PackDefinition, overlay: PackOverlay): PackDefinition {
  if (overlay.base !== base.key) {
    throw new Error(`Overlay ${overlay.key} targets base "${overlay.base}", not "${base.key}"`);
  }
  // An overlay's pipeline map replaces the base's. A base checklist for a pipeline the overlay replaces is dropped
  // (its stages may be gone) unless the overlay gives its own. Absent in both stays absent.
  const replaced = new Set((overlay.pipelines ?? []).map((p) => p.key));
  const kept = Object.entries(base.checklists ?? {}).filter(([k]) => !replaced.has(k));
  const checklists = base.checklists || overlay.checklists ? { ...Object.fromEntries(kept), ...overlay.checklists } : undefined;
  // An overlay's ROI block replaces the base's whole, like a pipeline with the same key. Absent in both stays absent.
  const roi = overlay.roi ?? base.roi;
  const internal = overlay.internal ?? base.internal;
  // Workflow templates: an overlay's template replaces the base's with the same key (R13). Absent in both stays absent.
  const workflows = base.workflows || overlay.workflows ? { ...base.workflows, ...overlay.workflows } : undefined;
  // Saved replies (Task R4a-2): an overlay's reply replaces the base's with the same name. Absent in both stays absent.
  const snippets = base.snippets || overlay.snippets ? byName(base.snippets ?? [], overlay.snippets) : undefined;
  // Services (Task R5a-1): an industry names its own visits, so an overlay's list replaces its base's, and an overlay without one has none
  // (credit repair, on hold, books nothing).
  const services = overlay.services;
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
    ...(checklists && { checklists }),
    ...(roi && { roi }),
    ...(internal !== undefined && { internal }),
    ...(workflows && { workflows }),
    ...(snippets && { snippets }),
    ...(services && { services }),
  };
  const result = packSchema.safeParse(merged);
  if (!result.success) throw new Error(`Invalid merged pack ${overlay.key}:\n${z.prettifyError(result.error)}`);
  return result.data;
}
