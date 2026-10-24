"use client";

import { Search } from "lucide-react";
import { useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { findBusinessPlaces } from "@/lib/actions/business-audits";
import type { PlaceCandidate } from "@/lib/business-audit/google";

// The place step of New audit (Audit Task 9; spec §4.1, §5.7, §7): "Find on Google" lists Google's candidate listings for the business's name
// and city; the person picks one, or "Not on Google" (their own observation, stored as a gap), or leaves it unchecked. Only the place ID is
// sent; the names and addresses shown here are never kept.
export const NOT_ON_GOOGLE = "none";

export function PlacePicker({ clientId, query, value, onChange }: {
  clientId: number;
  query: () => { name: string; city: string };
  value: string;
  onChange: (value: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [places, setPlaces] = useState<PlaceCandidate[]>([]);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function find() {
    const { name, city } = query();
    setError(null);
    if (!name.trim() || !city.trim()) {
      setError("Enter the business name and the city first.");
      return;
    }
    setBusy(true);
    setStatus("Searching Google…");
    try {
      const result = await findBusinessPlaces({ clientId, name, city });
      if (!result.ok) {
        setStatus("");
        setError(result.fieldErrors ? Object.values(result.fieldErrors)[0] ?? result.error : result.error);
        return;
      }
      setPlaces(result.data.places);
      if (!result.data.places.some((p) => p.id === value)) onChange("");
      setStatus(result.data.demo
        ? "Demo: Google is not searched for demo prospects."
        : result.data.places.length === 0
          ? "Google listed no match. Choose Not on Google, or change the name or city and search again."
          : `Google listed ${result.data.places.length === 1 ? "1 match" : `${result.data.places.length} matches`}. Choose the business's own listing.`);
    } catch {
      setStatus("");
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const option = (id: string, label: string, detail?: string) => (
    <label key={id} className="flex min-h-6 items-start gap-2 text-sm">
      <input type="radio" name="placeId" value={id} className="mt-0.5 size-4 shrink-0" checked={value === id} onChange={() => onChange(id)} />
      <span className="min-w-0 [overflow-wrap:anywhere]">{label}{detail ? <span className="block text-muted-foreground">{detail}</span> : null}</span>
    </label>
  );

  return (
    <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby="place-hint">
      <legend className="mb-1 text-sm font-medium">Google listing</legend>
      <p id="place-hint" className="text-sm text-muted-foreground">Optional. Its live Google data then shows on the audit; only the listing&apos;s ID is kept.</p>
      <div>
        <Button type="button" variant="outline" onClick={find} disabled={busy}><Search aria-hidden="true" />Find on Google</Button>
      </div>
      <p role="status" className="text-sm empty:hidden">{status}</p>
      <FormError id="place-error" message={error} />
      {option("", "Not checked")}
      {places.map((p) => option(p.id, p.name || "A listing with no name", p.address))}
      {option(NOT_ON_GOOGLE, "Not on Google", "I searched Google Maps and found no listing")}
      <p className="text-xs text-muted-foreground">Listings from Google Maps</p>
    </fieldset>
  );
}
