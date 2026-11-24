import "server-only";
// Grant intelligence Task 7 (spec §11, F3): the malware scanner's seam. No scanner is connected in Phases 1-2, so every file is "unscanned"
// and is read only under the agency's rule for unscanned files; there is no switch that says otherwise. Connecting one (a self-hosted
// ClamAV service or a scanning API) is Renan's configuration step (spec §14). A scan that throws is scan_failed (the extraction job).
export async function scanFile(bytes: Uint8Array): Promise<"clean" | "infected" | "unscanned"> {
  void bytes;
  return "unscanned";
}

/**
 * The agency's rule for a file's scan (spec §11, F3), the one rule the extraction job and the writer's page read follow: infected and
 * scan_failed are never read; an unscanned file is read under allow, never under block (GR010), and under ask only once someone chose Read it
 * anyway (GR009 until then).
 */
export function scanVerdict(scanned: "clean" | "infected" | "unscanned" | "scan_failed", policy: string, acked: boolean): "read" | "blocked" | "ask" {
  if (scanned === "infected" || scanned === "scan_failed") return "blocked";
  if (scanned === "clean" || policy === "allow") return "read";
  if (policy === "block") return "blocked";
  return acked ? "read" : "ask";
}
