import { ExternalLink } from "lucide-react";
import { Chip } from "@/components/ui/chip";
import type { SourceView } from "@/lib/grants/writer/sources";

// One source of the research as a chip (spec §11 "View sources"): its kind and label; opened in place (a native <details>, so it works
// with the keyboard and without script, on a server or a client page) it shows the quote with its page, link and retrieval date, or the
// fact with its document quote and confirmation date, and what the source may not be used for. `refs`: sourceViews of the page's input.
// The link is SourceLink's (source-line.tsx) written out: that module reaches server code, and this one is used on client pages too.
export function SourceChip({ refKey, refs }: { refKey: string; refs: Readonly<Record<string, SourceView>> }) {
  const s = refs[refKey];
  if (!s) return <Chip tone="warning">Not part of this research</Chip>;
  return (
    <details className="group/source flex max-w-full min-w-0 flex-col">
      <summary className="inline-flex min-h-6 w-fit max-w-full cursor-pointer list-none items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-xs text-muted-foreground [&::-webkit-details-marker]:hidden">
        <span className="shrink-0 font-medium text-foreground">{s.kind}:</span>{" "}
        <span className="min-w-0 truncate">{s.label}</span>
      </summary>
      <div className="mt-1.5 flex max-w-[70ch] flex-col gap-2 rounded-md bg-secondary/60 px-3 py-2.5 text-sm">
        <p className="[overflow-wrap:anywhere]">{s.label}</p>
        {s.cites.map((c, i) => (
          <div key={i} className="flex min-w-0 flex-col gap-1 border-l border-foreground/20 pl-3">
            {c.quote && <blockquote className="[overflow-wrap:anywhere]">“{c.quote}”</blockquote>}
            <p className="meta [overflow-wrap:anywhere]">
              {[c.title, c.page === null ? null : `Page ${c.page}`, c.retrieved && `Retrieved ${c.retrieved}`].filter(Boolean).join(" · ")}
              {c.url && (
                <>
                  {" · "}
                  <a href={c.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2">
                    Open the source
                    <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
                    <span className="sr-only">(opens in a new tab)</span>
                  </a>
                </>
              )}
            </p>
          </div>
        ))}
        {s.confirmed && <p className="meta">Confirmed {s.confirmed}.</p>}
        {s.note && <p className="meta">{s.note}</p>}
      </div>
    </details>
  );
}

// A list of sources, `label` naming it for a screen reader ("Sources of Project Summary"); an open one takes the row's full width.
export function SourceChips({ keys, refs, label }: { keys: readonly string[]; refs: Readonly<Record<string, SourceView>>; label: string }) {
  return (
    <ul aria-label={label} className="flex min-w-0 flex-wrap gap-1.5">
      {keys.map((key) => (
        <li key={key} className="max-w-full min-w-0 has-[details[open]]:basis-full">
          <SourceChip refKey={key} refs={refs} />
        </li>
      ))}
    </ul>
  );
}
