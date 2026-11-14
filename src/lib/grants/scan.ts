import "server-only";
// Grant intelligence Task 7 (spec §11, F3): the malware scanner's seam. No scanner is connected in Phases 1-2, so every file is "unscanned"
// and is read only under the agency's rule for unscanned files; there is no switch that says otherwise. Connecting one (a self-hosted
// ClamAV service or a scanning API) is Renan's configuration step (spec §14). A scan that throws is scan_failed (the extraction job).
export async function scanFile(bytes: Uint8Array): Promise<"clean" | "infected" | "unscanned"> {
  void bytes;
  return "unscanned";
}
