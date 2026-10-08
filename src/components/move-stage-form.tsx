"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError, SelectField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { moveOpportunity } from "@/lib/actions/opportunities";

// Moves a deal to another stage of its pipeline. A button sends the move, so arrowing through the list does not.
export function MoveStageForm({ id, stages, current }: { id: number; stages: { id: number; name: string }[]; current: number }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [chosen, setChosen] = useState(String(current));
  const [moved, setMoved] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMoved(null);
    if (!(await submit(() => moveOpportunity(id, Number(chosen))))) return;
    setMoved(`Moved to ${stages.find((s) => s.id === Number(chosen))?.name ?? "the new stage"}.`);
    router.refresh();
  }

  return (
    <form method="post" onSubmit={onSubmit} noValidate className="flex flex-wrap items-start gap-3">
      <SelectField label="Move to stage" id="move-stage" value={chosen} onChange={(event) => setChosen(event.target.value)}>
        {stages.map((stage) => (
          <option key={stage.id} value={stage.id}>{stage.name}</option>
        ))}
      </SelectField>
      <Button type="submit" disabled={busy || Number(chosen) === current} className="mt-6">Move</Button>
      <p role="status" className="mt-7 text-sm">{moved}</p>
      <FormError id="move-error" message={error} />
    </form>
  );
}
