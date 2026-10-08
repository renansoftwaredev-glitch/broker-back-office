"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { addStageChecklist } from "@/lib/actions/checklists";

const tasks = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;

// Adds the tasks of the deal's stage checklist. Pressing it again is safe: tasks added before are not added twice. `stageId` is the stage the
// page shows; the page keys the button by it, so a stage move starts the button again with no old result or error.
export function ChecklistButton({ opportunityId, stageId, count }: { opportunityId: number; stageId: number; count: number }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [result, setResult] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResult(null);
    const done = await submit(() => addStageChecklist(opportunityId, stageId));
    if (!done) return;
    setResult(done.added === 0 ? "These tasks were added before. Nothing new to add." : `Added ${tasks(done.added)}.`);
    router.refresh();
  }

  return (
    <form method="post" onSubmit={onSubmit} noValidate className="flex flex-wrap items-center gap-3">
      <Button type="submit" variant="secondary" disabled={busy}>Add the {tasks(count)} for this stage</Button>
      <p role="status" className="text-sm">{result}</p>
      <FormError id="checklist-error" message={error} />
    </form>
  );
}
