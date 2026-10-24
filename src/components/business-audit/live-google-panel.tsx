"use client";

import { MapPin } from "lucide-react";
import { useState } from "react";
import { LiveGoogleView } from "@/components/business-audit/live-google-view";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { showGoogleData } from "@/lib/actions/business-audits";
import type { LiveGoogle } from "@/lib/business-audit/google";

// "On Google Maps now" on the audit page (Audit Task 9; carry C187): Google is asked only when a person presses Show Google data (each call
// is billed and counted), never when the page reads its checks again every 10 s: the answer lives in this component's state, which the
// page's refresh keeps, and is written nowhere.
export function LiveGooglePanel({ clientId, auditId, zone, chosen }: { clientId: number; auditId: number; zone: string; chosen: boolean }) {
  const [data, setData] = useState<LiveGoogle | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function show() {
    setBusy(true);
    setError(null);
    try {
      const result = await showGoogleData({ clientId, auditId });
      if (result.ok) setData(result.data);
      else setError(result.error);
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="google-title" className="card flex min-w-0 flex-col gap-3 p-5">
      <h2 id="google-title" className="section-title">On Google Maps now</h2>
      {!chosen ? (
        <p className="text-sm text-muted-foreground">No Google listing was chosen for this audit.</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">Read from Google each time you ask; nothing of it is kept.</p>
          <div>
            <Button type="button" variant="outline" onClick={show} disabled={busy}><MapPin aria-hidden="true" />{data ? "Show again" : "Show Google data"}</Button>
          </div>
          <p role="status" className="sr-only">{busy ? "Asking Google…" : data ? "Google data shown below." : ""}</p>
          {data && <LiveGoogleView data={data} zone={zone} />}
          <FormError id="google-error" message={error} />
        </>
      )}
    </section>
  );
}
