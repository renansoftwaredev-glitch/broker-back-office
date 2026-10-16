"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId } from "react";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { Details } from "@/components/contact-sections";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { upsertLocation } from "@/lib/actions/settings";

// `phone` comes formatted from the server page ("(212) 456-7890"): the phone library stays out of the browser's bundle (Task 99).
export type LocationRow = { id: number; name: string; address: string | null; phone: string; timezone: string | null };
type Zones = { clientTimeZone: string; timeZones: string[] };

// Adds a location, or (with `location`) edits one. A location with no time zone of its own uses the client's.
function LocationForm({ clientId, clientTimeZone, timeZones, location }: Zones & { clientId: number; location?: LocationRow }) {
  const router = useRouter();
  const close = useCloseCollapsible();
  const uid = useId();
  const id = (name: string) => `${uid}-${name}`;
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(id(name)) ?? "");
    const saved = await submit(() =>
      upsertLocation({
        client_id: clientId,
        id: location?.id,
        name: text("name"),
        address: text("address"),
        phone: text("phone"),
        timezone: text("timezone") || null,
      }),
    );
    if (!saved) return;
    if (!location) form.reset();
    router.refresh();
    close();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex max-w-xl flex-col gap-4">
      <TextField label="Name (required)" id={id("name")} autoComplete="off" defaultValue={location?.name} error={fieldErrors.name} />
      <TextField label="Address (optional)" id={id("address")} autoComplete="off" defaultValue={location?.address ?? ""} error={fieldErrors.address} />
      <TextField
        label="Phone (optional, like +14155550123)"
        id={id("phone")}
        type="tel"
        autoComplete="off"
        defaultValue={location?.phone ?? ""}
        error={fieldErrors.phone}
      />
      <SelectField label="Time zone" id={id("timezone")} defaultValue={location?.timezone ?? ""} error={fieldErrors.timezone}>
        <option value="">Same as the client ({clientTimeZone})</option>
        {timeZones.map((zone) => (
          <option key={zone} value={zone}>{zone}</option>
        ))}
      </SelectField>
      <FormError id={id("form-error")} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div>
        <Button type="submit" disabled={busy}>{location ? "Save changes" : "Add location"}</Button>
      </div>
    </form>
  );
}

// `readOnly` (staff): the locations as text, with no edit or add forms.
export function LocationsEditor({ clientId, locations, readOnly, ...zones }: Zones & { clientId: number; locations: LocationRow[]; readOnly: boolean }) {
  return (
    <section aria-labelledby="locations-heading" className="card flex min-w-0 flex-col gap-3 p-5">
      <h2 id="locations-heading" className="section-title">Locations</h2>
      {locations.length === 0 ? (
        <p className="meta">No locations yet.</p>
      ) : (
        <ul aria-labelledby="locations-heading" className="flex flex-col gap-3">
          {locations.map((location) => (
            <li key={location.id} className="flex flex-col gap-3 rounded-md border p-4">
              <h3 className="font-medium break-words">{location.name}</h3>
              <Details
                items={[
                  ["Address", location.address],
                  ["Phone", location.phone],
                  ["Time zone", location.timezone ?? `${zones.clientTimeZone} (the client's)`],
                ]}
              />
              {!readOnly && (
                <Collapsible flat title={`Edit ${location.name}`}>
                  <LocationForm clientId={clientId} location={location} {...zones} />
                </Collapsible>
              )}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && (
        <Collapsible flat title="Add location">
          <LocationForm clientId={clientId} {...zones} />
        </Collapsible>
      )}
    </section>
  );
}
