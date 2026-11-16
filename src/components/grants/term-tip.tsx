"use client";

import { useId } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type ChipTone, chipClass } from "@/components/ui/chip";

// A term of art with its meaning (Phase 3 screens rule): a button that shows the meaning on hover and on focus, and carries it as its
// description, so a screen reader reads it too (the tooltip alone is not announced). `tone`: drawn as a chip (a licence state); without it,
// as a dotted-underlined word in the sentence.
export function TermTip({ term, tip, tone }: { term: string; tip: string; tone?: ChipTone }) {
  const id = useId();
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-describedby={id}
              className={tone ? `${chipClass(tone)} cursor-help` : "cursor-help rounded-sm underline decoration-dotted underline-offset-4"}
            >
              {term}
            </button>
          }
        />
        <TooltipContent>{tip}</TooltipContent>
      </Tooltip>
      <span id={id} hidden>
        {tip}
      </span>
    </>
  );
}
