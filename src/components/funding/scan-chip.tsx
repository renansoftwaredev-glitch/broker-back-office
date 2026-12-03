"use client";

import { useEffect, useState } from "react";
import { Chip } from "@/components/ui/chip";
import { documentScanStatuses } from "@/lib/actions/vault";

// Grant intelligence fix wave B (carry, Task 11; spec §11 "wherever it appears"): a document a grant workspace links shows its malware check
// in the vault's lists, the application packs and the contract file views, in the Documents tab's own words ("Not scanned for malware" until a
// scanner is connected). One call for the whole list; a document no grant workspace links shows nothing, as before.
export function useScanStatuses(ids: number[]): Record<number, string> {
  const [scans, setScans] = useState<Record<number, string>>({});
  const key = ids.join(",");
  useEffect(() => {
    if (key === "") return;
    let live = true;
    documentScanStatuses({ ids: key.split(",").map(Number) }).then(
      (result) => live && result.ok && setScans(result.data.scans),
      () => undefined, // the open dialog still warns before anything opens
    );
    return () => {
      live = false;
    };
  }, [key]);
  return scans;
}

// The malware check in the Documents tab's words (copied from the grants code the broker product removed).
const SCAN = {
  unscanned: { words: "Not scanned for malware", tone: "warning" },
  infected: { words: "Did not pass the malware check", tone: "danger" },
  scan_failed: { words: "The malware check could not finish", tone: "danger" },
} as const;

export function ScanChip({ scan }: { scan: string | undefined }) {
  const words = scan && scan !== "clean" ? SCAN[scan as keyof typeof SCAN] : undefined;
  return words ? <Chip tone={words.tone}>{words.words}</Chip> : null;
}
