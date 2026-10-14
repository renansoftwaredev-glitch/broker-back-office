"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { type FormEvent, useState, useTransition } from "react";
import { AppLink } from "@/components/app-link";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { findGbpLocations, saveGbpLocations, startGoogleConnect } from "@/lib/actions/connections";
import type { GbpLocation } from "@/lib/connectors/google/gbp";

// Google Business Profile on the Connections page (engine Task 31): connect it (Google's own page asks for "manage the Business Profile";
// what Google allowed before stays allowed), then choose the locations whose reviews come in. Owners and admins change it; every member
// reads which locations are chosen and how their last check went.

export type ChosenLocation = { ref: string; title: string; status: string };

export function BusinessProfile({ clientId, admin, allowed, chosen }: { clientId: number; admin: boolean; allowed: boolean; chosen: ChosenLocation[] }) {
  return (
    <section aria-labelledby="gbp-title" className="card flex min-w-0 flex-col gap-3 p-5">
      <h2 id="gbp-title" className="section-title">Google Business Profile reviews</h2>
      <p className="meta max-w-prose">
        New reviews on the chosen locations come in every 30 minutes and can start a workflow. Google must first approve this app&apos;s Business
        Profile access; until it does, each location reads &quot;Waiting for Google&apos;s API approval&quot;.
      </p>
      {chosen.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {chosen.map((location) => (
            <li key={location.ref}>
              <span className="font-medium">{location.title}</span> <span className="meta">· {location.status}</span>
            </li>
          ))}
        </ul>
      )}
      {chosen.length > 0 && <AppLink href={`/clients/${clientId}/reviews`} className="w-fit text-sm">Open the reviews</AppLink>}
      {!allowed ? (
        admin ? <ConnectBusinessProfile clientId={clientId} /> : <p className="meta">Business Profile is not connected. An owner or admin connects it.</p>
      ) : admin ? (
        <LocationChooser clientId={clientId} chosen={chosen.map((location) => location.ref)} />
      ) : (
        chosen.length === 0 && <p className="meta">No locations chosen yet. An owner or admin chooses them.</p>
      )}
    </section>
  );
}

function ConnectBusinessProfile({ clientId }: { clientId: number }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        const refused = await startGoogleConnect({ client_id: clientId, scopes: ["gbp"] });
        if (!refused.ok) setError(refused.error);
      } catch (thrown) {
        unstable_rethrow(thrown); // the redirect to Google's page
        setError("Could not reach the server. Check your connection and try again.");
      }
    });
  }

  return (
    <form method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-2">
      <div>
        <Button type="submit" disabled={pending} aria-describedby={error ? "gbp-connect-error" : undefined}>
          {pending ? "Opening Google…" : "Connect Business Profile"}
        </Button>
      </div>
      <FormError id="gbp-connect-error" message={error} />
    </form>
  );
}

function LocationChooser({ clientId, chosen }: { clientId: number; chosen: string[] }) {
  const router = useRouter();
  const { formRef, busy, error, submit } = useSubmit();
  const [locations, setLocations] = useState<GbpLocation[] | null>(null);
  const [status, setStatus] = useState("");

  async function find() {
    setStatus("");
    const found = await submit(() => findGbpLocations({ client_id: clientId }));
    if (!found) return;
    setLocations(found.locations);
    setStatus(found.locations.length === 0 ? "Google lists no Business Profile locations for this Google account." : `Google lists ${found.locations.length} location${found.locations.length === 1 ? "" : "s"}.`);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const refs = new FormData(event.currentTarget).getAll("ref").map(String);
    const saved = await submit(() => saveGbpLocations({ client_id: clientId, refs }));
    if (!saved) return;
    setLocations(null);
    setStatus(saved.saved === 0 ? "No locations chosen: no reviews come in." : `Saved. Reviews of ${saved.saved} location${saved.saved === 1 ? "" : "s"} come in within about 5 minutes.`);
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      {locations === null ? (
        <div>
          <Button type="button" variant="outline" disabled={busy} onClick={find}>{busy ? "Asking Google…" : chosen.length ? "Change locations" : "Choose locations"}</Button>
        </div>
      ) : (
        <>
          {locations.length > 0 && (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">Locations whose reviews come in</legend>
              {locations.map((location) => (
                <label key={location.ref} className="flex min-h-6 items-start gap-2 text-sm">
                  <input type="checkbox" name="ref" value={location.ref} defaultChecked={chosen.includes(location.ref)} className="mt-0.5 size-4" />
                  <span>
                    {location.title}
                    {location.address && <span className="meta"> · {location.address}</span>}
                    {!location.verified && <span className="meta"> · Not verified on Google: its reviews may not load</span>}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>Save locations</Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setLocations(null)}>Cancel</Button>
          </div>
        </>
      )}
      <FormError id="gbp-locations-error" message={error} />
      <p role="status" className="min-h-5 text-sm">{status}</p>
    </form>
  );
}
