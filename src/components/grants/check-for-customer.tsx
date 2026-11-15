"use client";

import { type FormEvent, useState } from "react";
import { FocusedError } from "@/components/focused-error";
import { SelectField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { startApplication } from "@/lib/actions/grant-applications";

const DECISION: Readonly<Record<string, string>> = { eligible: "Eligible", ineligible: "Ineligible", needs_verification: "Needs verification" };
const NEXT: Readonly<Record<string, string>> = {
  needs_verification: " A task to get the missing information is on the customer's primary contact.",
};

// "Check eligibility for" on a grant's page (spec §9.4; R1): the workspaces the viewer reaches, which the page read through row-level
// security (owners and admins: every active one of the client; staff: the ones assigned to them). Checking starts the customer's
// application through startApplication, which checks the reach again and refuses a closed grant (GR006). The result is said in a status
// line that stays on the page; the page's Customers checked list refreshes with it.
export function CheckForCustomer({ opportunityId, workspaces }: { opportunityId: number; workspaces: { id: number; company: string }[] }) {
  const { formRef, busy, error, submit } = useSubmit();
  const [done, setDone] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = Number(new FormData(event.currentTarget).get("workspace_id"));
    const company = workspaces.find((w) => w.id === id)?.company ?? "the customer";
    setDone("");
    const data = await submit(() => startApplication({ workspace_id: id, opportunity_id: opportunityId }));
    if (data) setDone(`Checked ${company}: ${DECISION[data.decision] ?? data.decision}.${NEXT[data.decision] ?? ""}`);
  }

  return (
    <form ref={formRef} onSubmit={(event) => void onSubmit(event)} className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-56">
          <SelectField label="Check eligibility for" id="check-workspace" name="workspace_id" defaultValue={String(workspaces[0]?.id ?? "")}>
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.company}
              </option>
            ))}
          </SelectField>
        </div>
        <Button type="submit" focusableWhenDisabled disabled={busy}>
          {busy ? "Checking…" : "Check eligibility"}
        </Button>
      </div>
      <FocusedError id="check-workspace-error" message={error} />
      <p role="status" className="text-sm empty:sr-only">{done}</p>
    </form>
  );
}
