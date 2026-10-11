"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { createClientWithPack } from "@/lib/actions/clients";
import { NEW_CLIENT_NOTICES } from "@/lib/plans/setup";
import type { PlanKey } from "@/lib/proposals/offer";

// `pack`: the option chosen at first ("" for none); the page passes only a value from `packs`. `plan` is the plan chosen at first, one of
// `plans` (the saved names). A pack marked `internal` makes Trifecta's own account, which has no plan: the plan choice is replaced by a line
// saying so, and the action decides the same from the stored pack.
export function NewClientForm({
  packs,
  plans,
  timeZones,
  pack = "",
  plan = "starter",
}: {
  packs: { value: string; label: string; internal: boolean }[];
  plans: { key: PlanKey; name: string }[];
  timeZones: string[];
  pack?: string;
  plan?: PlanKey;
}) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [chosen, setChosen] = useState(pack);
  const internal = packs.find((p) => p.value === chosen)?.internal === true;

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
          planKey: text("planKey") as PlanKey, // the action refuses anything but the three
        }),
      true,
    );
    if (!created) return;
    // A client whose plan was not set goes to its Plan tab, which says why (see NEW_CLIENT_NOTICES).
    const notice: keyof typeof NEW_CLIENT_NOTICES = internal ? "own" : "plan";
    router.push(created.planSet ? `/clients/${created.clientId}/contacts` : `/clients/${created.clientId}/settings/plan?notice=${notice}`);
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
      <SelectField
        label="Industry pack (required)"
        id="packKey"
        required
        defaultValue={pack}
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
      <div role="status" className="text-sm empty:hidden">
        {internal && "Trifecta's own account: every module, no plan fee."}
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
