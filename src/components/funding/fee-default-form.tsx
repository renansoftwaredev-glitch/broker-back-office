"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { setClientFeeDefault } from "@/lib/actions/money";
import { MONEY_WORDS } from "@/lib/funding/money";

// The funding client's default fee (Funding Task 36, FR59), in percent: Mark funded starts from it. Owners and admins with the money
// power only (the page decides; the database checks the same and audits every change).
export function FeeDefaultForm({ clientId, fee }: { clientId: number; fee: string }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [saved, setSaved] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    const typed = String(new FormData(event.currentTarget).get("fee") ?? "");
    if (!(await submit(() => setClientFeeDefault({ client_id: clientId, fee: typed })))) return;
    setSaved(true);
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} onChange={() => setSaved(false)} noValidate className="card flex max-w-xl flex-col gap-4 p-5">
      <TextField label={MONEY_WORDS.feeDefault} id="fee" inputMode="decimal" autoComplete="off" hint={MONEY_WORDS.feeDefaultHint} defaultValue={fee} error={fieldErrors.fee} />
      <FormError id="fee-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={busy}>
          {MONEY_WORDS.feeDefaultSave}
        </Button>
        <p role="status" className="text-sm">
          {saved ? MONEY_WORDS.feeDefaultSaved : ""}
        </p>
      </div>
    </form>
  );
}
