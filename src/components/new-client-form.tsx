"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState, useSyncExternalStore } from "react";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { createClientWithPack } from "@/lib/actions/clients";
import type { PlanKey } from "@/lib/proposals/offer";
import type { zoneChoices } from "@/lib/time";

// The browser's own time zone: the server cannot know it, so the first render has none and the one after hydration reads it.
const noChanges = () => () => {};
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

// `pack`: the option chosen at first ("" for none); the page passes only a value from `packs`. `plan` is the plan chosen at first, one of
// `plans` (the saved names). A pack marked `internal` makes Trifecta's own account, which has no plan: the plan choice is replaced by a line
// saying so, and the action decides the same from the stored pack. `timeZones`: the US zones, then the rest (zoneChoices); the browser's own
// zone is chosen at first when the list holds it (QA-1 G5).
export function NewClientForm({
  packs,
  plans,
  timeZones,
  pack = "",
  plan = "starter",
}: {
  packs: { value: string; label: string; internal: boolean }[];
  plans: { key: PlanKey; name: string }[];
  timeZones: ReturnType<typeof zoneChoices>;
  pack?: string;
  plan?: PlanKey;
}) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [chosen, setChosen] = useState(pack);
  const internal = packs.find((p) => p.value === chosen)?.internal === true;
  const local = useSyncExternalStore(noChanges, browserZone, () => "");
  const [zone, setZone] = useState<string | null>(null); // null: not chosen by hand
  const offered = [...timeZones.us, ...timeZones.other].some((z) => z.value === local);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    const [packKey = "", packVersion = ""] = text("packKey").split("@");
    const created = await submit(async () => {
      const result = await createClientWithPack({
        name: text("name"),
        timezone: text("timezone"),
        location: { name: text("location.name"), address: text("location.address"), phone: text("location.phone") },
        packKey,
        packVersion: Number(packVersion),
        planKey: text("planKey") as PlanKey, // the action refuses anything but the three
      });
      // the action words every refused zone "Choose a valid time zone"; with none chosen at all the field asks for one (QA-1 G5)
      return !result.ok && result.fieldErrors?.timezone && !text("timezone") ? { ...result, fieldErrors: { ...result.fieldErrors, timezone: "Choose a time zone" } } : result;
    }, true);
    if (!created) return;
    // A new client opens on its Home, the setup checklist (QA-1 G4). One whose plan was not set goes to its Plan tab, which says why (see
    // NEW_CLIENT_NOTICES): the action's choice, not this form's.
    router.push(created.planSet ? `/clients/${created.clientId}` : `/clients/${created.clientId}/settings/plan?notice=${created.outcome}`);
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextField label="Name (required)" id="name" autoComplete="off" required error={fieldErrors.name} />
      <SelectField
        label="Time zone (required)"
        id="timezone"
        required
        value={zone ?? (offered ? local : "")}
        onChange={(event) => setZone(event.target.value)}
        error={fieldErrors.timezone}
      >
        <option value="" disabled>
          Choose a time zone
        </option>
        <optgroup label="United States">
          {timeZones.us.map((z) => (
            <option key={z.value} value={z.value}>
              {z.label}
            </option>
          ))}
        </optgroup>
        <optgroup label="Other time zones">
          {timeZones.other.map((z) => (
            <option key={z.value} value={z.value}>
              {z.label}
            </option>
          ))}
        </optgroup>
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
      <SelectField
        label="Industry pack (required)"
        id="packKey"
        required
        value={chosen}
        onChange={(event) => setChosen(event.target.value)}
        error={fieldErrors.packKey ?? fieldErrors.packVersion}
      >
        <option value="" disabled>
          Choose a pack
        </option>
        {packs.map((pack) => (
          <option key={pack.value} value={pack.value}>
            {pack.label}
          </option>
        ))}
      </SelectField>
      {/* Kept in the form, only hidden, for an internal pack: its value is sent and ignored there, and returns when another pack is chosen. */}
      <div hidden={internal}>
        <SelectField label="Plan (required)" id="planKey" required defaultValue={plan} error={fieldErrors.planKey}>
          {plans.map((p) => (
            <option key={p.key} value={p.key}>
              {p.name}
            </option>
          ))}
        </SelectField>
      </div>
      <div role="status" className="text-sm empty:sr-only">
        {internal && "The platform's own account: every module, no plan fee."}
      </div>
      <FormError id="form-error" message={error} />
      <div>
        <Button type="submit" disabled={busy}>
          {busy ? "Creating…" : "Create client"}
        </Button>
      </div>
    </form>
  );
}
