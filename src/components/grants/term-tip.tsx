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

// Task 37 (carry 4): words that name a term of art ("NOFO", "cost share", "Assistance Listing", TERM_TOOLTIPS) with each term's first use
// as a TermTip, so the meaning is a hover or a tab away wherever the term appears in our words or a claim's.
export function Termed({ text, terms }: { text: string; terms: Readonly<Record<string, string>> }) {
  const names = Object.keys(terms);
  // the terms are plain words (letters and spaces), so they go into the pattern as they are
  const found = names.length === 0 ? null : new RegExp(`\\b(${names.join("|")})\\b`, "i").exec(text);
  if (!found) return <>{text}</>;
  const term = names.find((n) => n.toLowerCase() === found[1]!.toLowerCase())!;
  const rest = text.slice(found.index + found[0].length);
  // FR-3 (L50): punctuation that opens on the term ("(Assistance Listing") stays on its line, so no line ends on a lone "("
  const before = text.slice(0, found.index);
  const lead = /\S+$/.exec(before)?.[0] ?? "";
  return (
    <>
      {before.slice(0, before.length - lead.length)}
      {lead ? <span className="whitespace-nowrap">{lead}<TermTip term={found[0]} tip={terms[term]!} /></span> : <TermTip term={found[0]} tip={terms[term]!} />}
      <Termed text={rest} terms={Object.fromEntries(Object.entries(terms).filter(([n]) => n !== term))} />
    </>
  );
}
