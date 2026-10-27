"use client";

import { MapPin, Star } from "lucide-react";
import { useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { findLeadOnGoogle, showLeadOnGoogle } from "@/lib/actions/prospecting";
import type { PlaceCandidate } from "@/lib/business-audit/google";
import type { PlaceLive } from "@/lib/business-audit/live";

// Show on Google (Task R6a-7; spec "Data": Google Places only as place_id and live display; Screen decision 14: "Google Maps" credited where
// its data shows; the mock lead-drawer.html). Google is asked only when a person presses it; the answer lives in this component and is
// written nowhere. A lead with no place yet shows Google's candidates for its name and city; the one picked is kept as the lead's place id.
const OFFLINE = "Could not reach the server. Check your connection and try again.";
const STATUS: Record<string, string> = { OPERATIONAL: "Open", CLOSED_TEMPORARILY: "Closed for now", CLOSED_PERMANENTLY: "Closed for good" };

export function GooglePanel({ clientId, leadId, hasPlace }: { clientId: number; leadId: number; hasPlace: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [places, setPlaces] = useState<PlaceCandidate[] | null>(null);
  const [live, setLive] = useState<{ place: PlaceLive | null; demo: boolean } | null>(null);

  async function ask<T>(run: () => Promise<{ ok: true; data: T } | { ok: false; error: string }>, then: (data: T) => void) {
    setBusy(true);
    setError(null);
    try {
      const result = await run();
      if (result.ok) then(result.data);
      else setError(result.error);
    } catch {
      setError(OFFLINE);
    }
    setBusy(false);
  }
  const show = (placeId?: string) => ask(() => showLeadOnGoogle({ clientId, leadId, placeId }), (d) => { setLive(d); setPlaces(null); });
  const find = () => ask(() => findLeadOnGoogle({ clientId, leadId }), (d) => (d.demo ? setLive({ place: null, demo: true }) : setPlaces(d.places)));

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={() => (hasPlace || live ? show() : find())}><MapPin aria-hidden="true" />{live ? "Show again" : "Show on Google"}</Button>
        {(hasPlace || live) && <Button type="button" variant="ghost" disabled={busy} onClick={find}>Pick another place</Button>}
      </div>
      <p role="status" className="sr-only">{busy ? "Asking Google…" : live ? "Google's listing is shown below." : places ? `${places.length} places found.` : ""}</p>
      {places && (
        places.length === 0 ? <p className="text-sm">Google found no place for this name and city.</p> : (
          <ul aria-label="Places on Google" className="flex flex-col divide-y rounded-md border">
            {places.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0"><span className="font-medium">{p.name}</span><span className="meta block">{p.address}</span></span>
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => show(p.id)} aria-label={`This is the business: ${p.name}, ${p.address}`}>This is the business</Button>
              </li>
            ))}
          </ul>
        )
      )}
      {live && (live.demo ? <p className="text-sm">Demo data: Google is not asked in the demo.</p> : live.place ? (
        <div className="flex flex-col gap-1 rounded-md border p-3 text-sm">
          <p className="font-medium">{live.place.name}</p>
          <p className="flex flex-wrap items-center gap-x-2">
            {live.place.rating !== null && <span className="flex items-center gap-1"><Star aria-hidden="true" className="size-3.5" />{live.place.rating} ({live.place.reviews ?? 0} reviews)</span>}
            {live.place.status && <span>{STATUS[live.place.status] ?? live.place.status}</span>}
          </p>
          {live.place.address && <p className="meta">{live.place.address}</p>}
          <p className="meta">Shown live and not saved. Nothing from Google goes into a fact or an email. Only the place&apos;s ID is kept.</p>
          <p className="meta">Data from Google Maps</p>
        </div>
      ) : <p className="text-sm">Google has no listing for this place any more. Pick another place.</p>)}
      <FormError id="google-error" message={error} />
    </div>
  );
}
