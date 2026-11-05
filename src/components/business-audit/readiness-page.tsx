import { Star } from "lucide-react";
import { Fragment } from "react";
import { type Level, type PlanLine, READINESS_WORDS as W, type ReadinessPart } from "@/lib/business-audit/readiness";
import type { SourceRef } from "@/lib/proposals/figures";

// Page 2, "Your time-back plan" (Task AR-4b; ai-readiness-spec.md revision 2.1 §10.1, §11; mock LEDGER design/mock-ar-4b-page2.html): the
// frozen readiness part as AuditReport prints it after page 1, on screen and on its own Letter page. Every word is the part's own or
// READINESS_WORDS's, never retyped here; the lead line comes first (N1, I5); hours and money print only when the part holds them (the
// reviewer's switch, PG5b). Status is a word plus a shape. Each workflow's approved line prints whole (C365): page 2 never cuts a sentence.

/** A source as every source list prints it: its name, day, address and kind. */
export const sourceLine = (s: SourceRef) => `${s.name}${s.date ? `, ${s.date}` : ""}${s.url ? `, ${s.url}` : ""}${s.kind ? ` (${s.kind})` : ""}`;

// a filled circle (ready), a half (after setup), an open one (groundwork first), beside the level's word
function Shape({ level }: { level: Level }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="mt-0.5 size-3.5 shrink-0">
      <circle cx="8" cy="8" r="6.5" fill={level === "ready" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.5" />
      {level === "after_setup" && <path d="M8 1.5a6.5 6.5 0 0 1 0 13z" fill="currentColor" />}
    </svg>
  );
}

const HEADINGS = { 2: "h2", 3: "h3", 4: "h4", 5: "h5", 6: "h6" } as const;

function Line({ line: l }: { line: PlanLine }) {
  return (
    <li className="flex flex-col gap-0.5 break-inside-avoid">
      <p className="[overflow-wrap:anywhere]">
        {l.start_here && (
          <>
            <span className="inline-flex items-baseline gap-0.5 font-semibold text-brand-strong"><Star aria-hidden="true" className="size-3 self-center fill-current" />{W.start_here}</span>
            {" · "}
          </>
        )}
        <b className="font-semibold">{`${l.label}${l.texts ? "*" : ""}`}</b>
        {` · ${l.role} · ${l.build}${l.hours?.text ? ` · ${l.hours.text}` : ""}`}
      </p>
      <p className="text-[0.8125rem] leading-[1.125rem] text-muted-foreground [overflow-wrap:anywhere]">
        {l.refs.map((r, i) => <Fragment key={r.name}>{i > 0 && " "}<b className="font-medium text-foreground">{`${r.name}:`}</b>{` ${r.line}`}</Fragment>)}
      </p>
    </li>
  );
}

/** `level` 1 on the printed page (page 2's title an h2 under its one h1); 3 inside the audit page, one level under page 1's title. */
export function ReadinessPage({ part: p, business, preparedBy, sources, at, level }: {
  part: ReadinessPart; business: string; preparedBy: string; sources: readonly SourceRef[]; at: string; level: 1 | 3;
}) {
  const Title = HEADINGS[(level + 1) as 2 | 4];
  const Part = HEADINGS[(level + 2) as 3 | 5];
  const Window = HEADINGS[(level + 3) as 4 | 6];
  const first = p.windows.find((w) => w.key === "first_30")!;
  const before = p.before_we_start.fixes.length > 0;
  const windows = p.windows.filter((w) => w.lines.length > 0 || (w === first && (before || p.no_quick_win !== null)));
  const groundwork = p.groundwork.fixes.length > 0 || p.groundwork.lines.length > 0;
  return (
    <section data-readiness-page aria-labelledby={`${at}-plan`} className="mt-6 flex flex-col gap-3 border-t pt-6 [overflow-wrap:anywhere]">
      <header className="flex flex-col gap-0.5 border-b pb-3">
        <Title id={`${at}-plan`} className="font-heading text-[1.375rem] leading-7 font-medium [overflow-wrap:anywhere]">{`${W.title}: ${business}`}</Title>
        <p className="text-muted-foreground">{`${W.from_call(p.told_on)} · ${W.prepared_by(preparedBy)}`}</p>
      </header>
      <p className="font-heading text-[1.0625rem] leading-6 font-medium">{W.lead}</p>

      {/* columns by the text size, not the window: at 200% text the tiles and the areas stack, on paper they sit side by side */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(12rem,100%),1fr))] gap-2">
        <p className="rounded-md border bg-muted px-3 py-2 font-heading text-base leading-[1.375rem] font-semibold">{p.tile.text}</p>
        <p className="rounded-md border bg-muted px-3 py-2 font-heading text-base leading-[1.375rem] font-semibold">{p.dated.text}</p>
        {p.hours && (
          <p className="rounded-md border bg-muted px-3 py-2">
            <b className="block font-heading text-base leading-[1.375rem] font-semibold">{p.hours.tile}</b>
            {p.money?.text}
          </p>
        )}
      </div>

      <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(8rem,100%),1fr))] gap-x-3 gap-y-1">
        {p.areas.map((a) => (
          <li key={a.key} className="flex items-start gap-1.5">
            <Shape level={a.level} />
            <span><b className="block font-semibold">{a.name}</b>{a.word}</span>
          </li>
        ))}
      </ul>

      <section aria-labelledby={`${at}-plan-steps`} className="flex flex-col gap-2 border-t pt-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <Part id={`${at}-plan-steps`} className="font-heading text-[1.0625rem] leading-6 font-semibold">{W.plan}</Part>
          {p.build_label && <p className="text-[0.8125rem] text-muted-foreground">{p.build_label}</p>}
        </div>
        {windows.map((w) => (
          <Fragment key={w.key}>
            <Window className="font-heading text-[0.9375rem] font-semibold">{w.heading}</Window>
            {w === first && before && (
              <div className="flex flex-col gap-0.5 rounded-md bg-muted px-3 py-1.5 text-[0.8125rem]">
                <p className="font-semibold">{W.before_we_start}</p>
                <ul className="list-disc pl-4 sm:columns-2 sm:gap-8">{p.before_we_start.fixes.map((f) => <li key={f} className="break-inside-avoid">{f}</li>)}</ul>
                {p.before_we_start.more && <p className="text-muted-foreground">{p.before_we_start.more}</p>}
              </div>
            )}
            {w === first && p.no_quick_win && <p>{p.no_quick_win}</p>}
            {w.lines.length > 0 && <ol className="flex flex-col gap-1.5">{w.lines.map((l) => <Line key={l.task} line={l} />)}</ol>}
          </Fragment>
        ))}
        {groundwork && (
          <>
            <Window className="font-heading text-[0.9375rem] font-semibold">{p.groundwork.heading}</Window>
            {p.groundwork.fixes.length > 0 && <ul className="list-disc pl-4 text-[0.8125rem]">{p.groundwork.fixes.map((f) => <li key={f}>{f}</li>)}</ul>}
            {p.groundwork.lines.length > 0 && <ol className="flex flex-col gap-1.5">{p.groundwork.lines.map((l) => <Line key={l.task} line={l} />)}</ol>}
          </>
        )}
        <div className="flex flex-col gap-0.5 text-[0.8125rem]">
          {p.more_tasks && <p className="text-muted-foreground">{p.more_tasks}</p>}
          {p.texting_note && <p className="text-muted-foreground">{p.texting_note}</p>}
          {p.books_note && <p>{p.books_note}</p>}
          {/* §10.1 cut order step 3 (fix round 1, I1): the sheets' line and "We build and run…" on one line */}
          <p>{`${W.sheets} ${W.we_build}`}</p>
        </div>
      </section>

      <footer className="flex flex-col gap-1 border-t pt-3 text-[0.8125rem]">
        <Part className="font-heading text-[0.9375rem] font-semibold">{W.method_heading}</Part>
        <p>{W.method}</p>
        {p.formula && <p className="text-muted-foreground">{p.formula}</p>}
        {/* §10.1's order: after How we worked it out, before Not a promise and the sources (fix round 1, M1) */}
        <p className="text-muted-foreground">{W.label(p.told_on)}</p>
        <p className="font-medium">{p.hours ? W.closing : W.not_a_promise}</p>
        <Part className="font-heading text-[0.9375rem] font-semibold">{W.sources}</Part>
        <ol className="list-decimal pl-5">
          {p.sources.map((n) => <li key={n} value={n} className="[overflow-wrap:anywhere]">{sourceLine(sources[n - 1]!)}</li>)}
        </ol>
      </footer>
    </section>
  );
}
