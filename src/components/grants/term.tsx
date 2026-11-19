"use client";

import { type ReactNode, useId } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { TERMS } from "@/lib/grants/ops/words";

// Grant platform Phase 5: a term with its tooltip (spec §10): the words show on hover and focus, and are the trigger's accessible description.
export function Term({ term, children }: { term: keyof typeof TERMS; children: ReactNode }) {
  const id = useId();
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <button type="button" aria-describedby={id} className="cursor-help rounded-sm underline decoration-dotted underline-offset-4">
              {children}
            </button>
          }
        />
        <TooltipContent>{TERMS[term]}</TooltipContent>
      </Tooltip>
      <span id={id} hidden>
        {TERMS[term]}
      </span>
    </>
  );
}
