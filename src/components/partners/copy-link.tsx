"use client";

import { Copy } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";

// A link shown in full with a Copy button (Task 94b: a partner's referral link, on the partner's home and the staff partner page). Without
// JavaScript the link is still there to select and copy.
export function CopyLink({ url, label }: { url: string; label: string }) {
  const [said, setSaid] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setSaid("Link copied.");
    } catch {
      setSaid("Could not copy. Select the link and copy it.");
    }
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-surface-2 px-3 py-2">
        <span className="min-w-0 flex-1 text-[0.8125rem] font-medium [overflow-wrap:anywhere]">{url}</span>
        <Button type="button" variant="outline" size="sm" onClick={copy} aria-label={label}>
          <Copy aria-hidden="true" />
          Copy
        </Button>
      </div>
      <p role="status" className="meta">
        {said}
      </p>
    </div>
  );
}
