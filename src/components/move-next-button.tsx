"use client";

import { ArrowRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { moveOpportunity } from "@/lib/actions/opportunities";

// The deal page's primary action (Task 98-2c): move the deal to the next stage of its pipeline in one press, the same move the board and
// "Move to another stage" make. What happened is said in the status line; on a phone the button is pinned to the bottom of the screen.
export function MoveNextButton({ id, next }: { id: number; next: { id: number; name: string } }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [moved, setMoved] = useState("");
  const status = useRef<HTMLParagraphElement>(null);

  async function onClick() {
    setMoved("");
    if (!(await submit(() => moveOpportunity(id, next.id)))) return;
    setMoved(`Moved to ${next.name}.`);
    status.current?.focus(); // the button may go (a last stage has no next), so focus waits on what happened (WCAG 2.4.3)
    router.refresh();
  }

  return (
    <div className="flex flex-col items-end gap-1 max-md:items-start">
      <Button
        type="button"
        disabled={busy}
        onClick={onClick}
        data-pinned-bar
        className="max-w-full max-md:fixed max-md:inset-x-4 max-md:bottom-4 max-md:z-20 max-md:h-12 max-md:shadow-md"
      >
        <ArrowRight aria-hidden="true" />
        <span className="truncate">Move to {next.name}</span>
      </Button>
      <p ref={status} tabIndex={-1} role="status" className="text-sm empty:hidden">{moved}</p>
      <FormError id="move-next-error" message={error} />
    </div>
  );
}
