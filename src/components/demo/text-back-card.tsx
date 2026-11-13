import { MessageSquareText } from "lucide-react";
import { Chip } from "@/components/ui/chip";
import { DEMO_WORDS } from "@/lib/demo/context";

// Task DS-3 (demo spec §2 D-g, D-h row 6): the missed-call text-back, shown and never sent. The text is code's, from the pack's own words
// (context.ts textBack), as the caller's phone would show it.
export function TextBackCard({ text, id }: { text: string; id?: string }) {
  return (
    <section id={id} aria-labelledby="text-back-title" className="card flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="text-back-title" className="flex items-center gap-2 text-sm font-semibold">
          <MessageSquareText aria-hidden="true" className="size-4 text-muted-foreground" />
          {DEMO_WORDS.textBackTitle}
        </h3>
        <Chip tone="neutral">{DEMO_WORDS.textBackTag}</Chip>
      </div>
      <p className="max-w-[34ch] self-start rounded-2xl rounded-bl-md bg-surface-2 px-3.5 py-2.5 text-sm leading-6 break-words">{text}</p>
      <p className="meta">{DEMO_WORDS.textBackTo}</p>
    </section>
  );
}
