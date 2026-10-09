"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { createClientWithPack } from "@/lib/actions/clients";

// `pack`: the option chosen at first ("" for none); the page passes only a value from `packs`.
export function NewClientForm({ packs, timeZones, pack = "" }: { packs: { value: string; label: string }[]; timeZones: string[]; pack?: string }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    const [packKey = "", packVersion = ""] = text("packKey").split("@");
    const created = await submit(
      () =>
        createClientWithPack({
          name: text("name"),
          timezone: text("timezone"),
          location: { name: text("location.name"), address: text("location.address"), phone: text("location.phone") },
          packKey,
          packVersion: Number(packVersion),
        }),
      true,
    );
    if (created) router.push(`/clients/${created.clientId}/contacts`);
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextField label="Name (required)" id="name" autoComplete="off" required error={fieldErrors.name} />
      <SelectField label="Time zone (required)" id="timezone" required defaultValue="" error={fieldErrors.timezone}>
        <option value="" disabled>
          Choose a time zone
        </option>
        {timeZones.map((zone) => (
          <option key={zone} value={zone}>
            {zone}
          </option>
        ))}
      </SelectField>
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 font-medium">First location</legend>
        <TextField label="Location name (required)" id="location.name" autoComplete="off" required error={fieldErrors["location.name"]} />
        <TextField label="Location address (optional)" id="location.address" autoComplete="off" error={fieldErrors["location.address"]} />
        <TextField
          label="Location phone (optional, like +14155550123)"
          id="location.phone"
          type="tel"
          autoComplete="off"
          error={fieldErrors["location.phone"]}
        />
      </fieldset>
      <SelectField label="Industry pack (required)" id="packKey" required defaultValue={pack} error={fieldErrors.packKey ?? fieldErrors.packVersion}>
        <option value="" disabled>
          Choose a pack
        </option>
        {packs.map((pack) => (
          <option key={pack.value} value={pack.value}>
            {pack.label}
          </option>
        ))}
      </SelectField>
      <FormError id="form-error" message={error} />
      <div>
        <Button type="submit" disabled={busy}>
          {busy ? "Creating…" : "Create client"}
        </Button>
      </div>
    </form>
  );
}
