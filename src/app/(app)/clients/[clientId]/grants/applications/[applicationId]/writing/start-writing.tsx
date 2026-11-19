"use client";

import { useRouter } from "next/navigation";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { buildPlan, startWriting } from "@/lib/actions/grant-writing";

// "Start writing" (grant writer Phase 4 Task 7, spec §9, §16.1): starts the writing (strategy approval to drafting; GR100 in its own words
// when the research is not ready), builds the plan from the funder's own instructions and criteria, and opens the Plan page. A plan that
// could not be built is built from the Plan page instead, which offers it.
export function StartWriting({ clientId, applicationId, plan }: { clientId: number; applicationId: number; plan: string }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  async function start() {
    if ((await submit(() => startWriting(clientId, applicationId), true)) === null) return;
    await buildPlan(clientId, applicationId).catch(() => undefined); // its refusal is the Plan page's to show (Build the plan there)
    router.push(plan);
  }
  return (
    <div className="flex max-w-sm flex-col items-start gap-1">
      <Button type="button" focusableWhenDisabled disabled={busy} aria-describedby={error ? "start-writing-error" : undefined} onClick={() => void start()}>
        {busy ? "Starting…" : "Start writing"}
      </Button>
      <FormError id="start-writing-error" message={error} />
    </div>
  );
}
