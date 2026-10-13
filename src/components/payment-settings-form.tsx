"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError, SelectField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { setDefaultProvider } from "@/lib/actions/payments";

// The client's default payment provider (engine Task 24): new invoices and "Create a payment link" steps use it. One default per client.
// `unavailable`: the saved provider is not one the client may use now (disconnected, or Stripe on a client now on a status-only pack), so
// invoices and payment links wait until another is chosen.
export function PaymentSettingsForm({ clientId, current, unavailable, options }: { clientId: number; current: string; unavailable: string | null; options: { key: string; name: string }[] }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [saved, setSaved] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    const provider = String(new FormData(event.currentTarget).get("default-provider") ?? "");
    if (!(await submit(() => setDefaultProvider({ client_id: clientId, provider })))) return;
    setSaved(true);
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} onChange={() => setSaved(false)} noValidate className="card flex max-w-xl flex-col gap-4 p-5">
      {unavailable && (
        <p role="alert" className="text-sm text-destructive">
          {unavailable} is saved as the default but cannot be used now. Choose another provider.
        </p>
      )}
      <SelectField
        label="Default payment provider"
        id="default-provider"
        name="default-provider"
        hint="New invoices and payment links use it. Manual records cash and checks; it makes no payment links."
        defaultValue={current}
        error={fieldErrors.provider}
      >
        {options.map((option) => (
          <option key={option.key} value={option.key}>
            {option.name}
          </option>
        ))}
      </SelectField>
      <FormError id="payment-settings-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={busy}>
          Save
        </Button>
        <p role="status" className="text-sm">
          {saved ? "Saved." : ""}
        </p>
      </div>
    </form>
  );
}
