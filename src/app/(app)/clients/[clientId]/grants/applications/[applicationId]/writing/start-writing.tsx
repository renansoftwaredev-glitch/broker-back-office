"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AppLink } from "@/components/app-link";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { buildPlan, startWriting } from "@/lib/actions/grant-writing";
import { blockedWay } from "@/lib/grants/writer/guide/steps";

// "Start writing" (grant writer Phase 4 Task 7, spec §9, §16.1): starts the writing (strategy approval to drafting; GR100 in its own words
// when the research is not ready), builds the plan from the funder's own instructions and criteria, and opens the Plan page. A plan that
// could not be built is built from the Plan page instead, which offers it. Delta review M4: research Phase 3 holds back comes with its step,
// whose label and link show under the refusal (blockedWay).
export function StartWriting({ clientId, applicationId, plan }: { clientId: number; applicationId: number; plan: string }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [way, setWay] = useState<{ label: string; href: string } | null>(null);
  async function start() {
    setWay(null);
    const started = await submit(async () => {
      const result = await startWriting(clientId, applicationId);
      if (!result.ok && "step" in result && result.step) setWay(blockedWay(result.step.action, `/clients/${clientId}/grants/applications/${applicationId}`));
      return result;
    }, true);
    if (started === null) return;
    await buildPlan(clientId, applicationId).catch(() => undefined); // its refusal is the Plan page's to show (Build the plan there)
    router.push(plan);
  }
  return (
    <div className="flex max-w-sm flex-col items-start gap-1">
      <Button type="button" focusableWhenDisabled disabled={busy} aria-describedby={error ? "start-writing-error" : undefined} onClick={() => void start()}>
        {busy ? "Starting…" : "Start writing"}
      </Button>
      <FormError id="start-writing-error" message={error} />
      {error && way && <AppLink href={way.href} className="text-sm">{way.label}</AppLink>}
    </div>
  );
}
