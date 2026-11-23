"use client";

import { ChevronRight, Copy, LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { refreshWhile, SPEAKER, SUMMARY_LABELS, settled, type TranscriptView } from "@/lib/calls/words";

// Task R4b-3: under a call with a recording or voicemail, in the thread and on the contact's timeline: "Writing out …" until Twilio's
// callback, a failure in words, or the AI summary (three labelled lines, or why there is none) and the transcript, collapsed, with Copy.
// Staff see it as they see the call (calls are not money). The text is shown as text only, never as markup. Fix round 1: while something is
// still coming the page looks again (I-3; re-review R-2: 20 s, then 5 minutes [A], one timer per page, never while hidden; the inbox's live updates listen to conversations only); each card is named by its
// call's time (M-5: one landmark name per call); Copy that cannot reach the clipboard says so (M-6).

export function CallNotes({ view, noun, when, className }: { view: TranscriptView; noun: "call" | "voicemail"; when: string; className?: string }) {
  const [copied, setCopied] = useState("");
  const router = useRouter();
  const done = settled(view);
  const late = view.late === true;
  useEffect(() => (done ? undefined : refreshWhile(() => router.refresh(), late)), [done, late, router]);
  if (view.kind !== "done") {
    return (
      <p role={view.kind === "pending" ? "status" : undefined} className={`flex items-center gap-2 text-xs text-muted-foreground ${className ?? ""}`}>
        {view.kind === "pending" && <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 motion-safe:animate-spin" />}
        {view.words}
      </p>
    );
  }
  const lines = view.body === "" ? [] : view.body.split("\n");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(view.body); // no clipboard (an insecure page, some embedded browsers) throws here
      setCopied("Transcript copied.");
    } catch {
      setCopied("Copy did not work. Select the text and copy it.");
    }
  };
  return (
    <section aria-label={`${noun === "call" ? "Call notes" : "Voicemail notes"}, ${when}`} className={`w-full max-w-md overflow-hidden rounded-lg border bg-card text-left shadow-xs ${className ?? ""}`}>
      {view.summary && (
        <div className="px-3.5 py-3">
          <h3 className="mb-2 text-xs font-semibold text-muted-foreground">AI summary</h3>
          <dl className="grid grid-cols-[5.25rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
            {view.summary.map((line, i) => (
              <div key={SUMMARY_LABELS[i] ?? i} className="contents">
                <dt className="text-muted-foreground">{SUMMARY_LABELS[i]}</dt>
                <dd className="break-words">{line}</dd>
              </div>
            ))}
            {/* AIO-1 B11: the after-call fields the summary gave, each checked against its list */}
            {(view.fields ?? []).map((f) => (
              <div key={f.label} className="contents">
                <dt className="text-muted-foreground">{f.label}</dt>
                <dd className={f.value === "Urgent" ? "font-semibold text-destructive" : undefined}>{f.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {view.writing && (
        <p role="status" className="flex items-center gap-2 px-3.5 py-2.5 text-xs text-muted-foreground">
          <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 motion-safe:animate-spin" />
          Writing the AI summary.
        </p>
      )}
      {view.why && <p className="px-3.5 py-2.5 text-xs text-muted-foreground">{view.why}</p>}
      {lines.length > 0 && (
        <details className="group border-t first:border-t-0">
          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 px-3.5 text-sm font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 transition-transform duration-200 ease-out group-open:rotate-90 motion-reduce:transition-none" />
            <span>Transcript</span>
            <span className="ml-auto text-xs font-normal text-muted-foreground">
              {lines.length} {lines.length === 1 ? "line" : "lines"}
            </span>
          </summary>
          <div role="region" aria-label={`Transcript of the ${noun}`} tabIndex={0} className="flex max-h-64 flex-col gap-1.5 overflow-y-auto px-3.5 pt-1 pb-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring">
            {lines.map((line, i) => {
              const speaker = SPEAKER.exec(line)?.[1];
              return (
                <p key={i} className="break-words">
                  {speaker && <b className="font-semibold">{speaker}:</b>}
                  {speaker && " "}
                  {speaker ? line.slice(speaker.length + 2) : line}
                </p>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t px-3.5 py-2.5">
            <Button type="button" size="sm" variant="outline" onClick={copy}>
              <Copy aria-hidden="true" />
              Copy transcript
            </Button>
            <span role="status" className="text-xs text-muted-foreground">
              {copied}
            </span>
          </div>
        </details>
      )}
    </section>
  );
}
