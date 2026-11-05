import { CircleAlert, CircleCheck, CircleMinus, MapPin } from "lucide-react";
import type { ReactNode } from "react";
import type { LiveGoogle } from "@/lib/business-audit/google";
import type { AuditReport as Report } from "@/lib/business-audit/report";
import { formatDateTime } from "@/lib/format";
import { showValue, usd } from "@/lib/proposals/figure";
import type { Labelled } from "@/lib/proposals/figures";
import { ReadinessPage, sourceLine } from "./readiness-page";

// The one-page report (Audit Task 13; spec §8; mock LEDGER design/mocks/audit/report.html): one component for the audit page's preview and the
// printed page. A header band, three glance tiles, the 2 x 2 grid (what you lack, need, could save, could gain), the live Google strip
// (passed in at render, never stored), how we checked and the sources. Status is words plus a shape. On paper, a long sentence is cut at a
// word with "…" (the screen shows it whole), and the evidence page prints only when the reviewer asked for it. Task AR-4b: page 2, "Your
// time-back plan", follows page 1 on a page of its own when the frozen report holds `readiness` (readiness-page.tsx), before the evidence page.

export const PRINT_CUT = 110; // [A] characters of a sentence on paper before it is cut at a word
export const AUDIT_PRINT_CSS = [
  "@page { size: letter; margin: 0 }",
  "@media print { html { font-size: 10.5px; } body { display: block; background: #fff; } [data-proposal] { background: #fff; }",
  "  [data-print-hide] { display: none !important; }",
  "  [data-sheet] { border: 0 !important; box-shadow: none !important; padding: 0 !important; } [data-paper] { max-width: none !important; padding: 0.45in 0.5in !important; }",
  // page 2 (AR-4b) on a Letter page of its own after page 1, the evidence page, when ticked, after it; each starts 0.45in down, as page 1 does
  // (the page margin is 0, so the browser prints no address header)
  "  [data-readiness-page] { break-before: page; border-top: 0 !important; margin-top: 0 !important; padding-top: 0.45in !important; }",
  "  [data-evidence-page] { break-before: page; border-top: 0 !important; margin-top: 0 !important; padding-top: 0.45in !important; } }",
].join("\n");

/** A sentence whole on screen; on paper, cut at a word with "…" when it is longer than PRINT_CUT. */
// A sentence's closing date ("… on Oct 24, 2026." or "(read Oct 24, 2026).") is kept whole on paper: when it was seen is part of the fact
// (fix round 1, M10).
const DATE_TAIL = /\s(?:on [A-Z][a-z]{2} \d{1,2}, \d{4}|\(read [A-Z][a-z]{2} \d{1,2}, \d{4}\))\.$/;

/** A sentence as paper shows it: whole up to PRINT_CUT characters, else cut at a word with "…", its closing date kept. */
export function paperCut(text: string): string {
  if (text.length <= PRINT_CUT) return text;
  const tail = DATE_TAIL.exec(text)?.[0] ?? "";
  const head = text.slice(0, text.length - tail.length);
  const room = PRINT_CUT - 1 - tail.length;
  const space = head.lastIndexOf(" ", room);
  return `${head.slice(0, space > 0 ? space : room)}…${tail}`;
}

export function Sentence({ text }: { text: string }) {
  if (text.length <= PRINT_CUT) return <>{text}</>;
  return (
    <>
      <span data-full className="print:hidden">{text}</span>
      <span data-cut className="hidden print:inline">{paperCut(text)}</span>
    </>
  );
}

const day = (date: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
const cite = (n: number | number[] | undefined) => {
  const list = (Array.isArray(n) ? n : n ? [n] : []).filter((x) => x > 0);
  return list.length > 0 ? <sup className="text-[0.6875rem] text-muted-foreground">{` [${list.join(", ")}]`}</sup> : null;
};
const money = (l: Labelled | null) => (l ? usd(l.value) : "");

type Level = 1 | 3;
// The headings at a level, as plain element names (h1 to h4)
const HEADINGS = { 1: "h1", 2: "h2", 3: "h3", 4: "h4" } as const;

function Part({ n, id, title, level, children }: { n: number; id: string; title: string; level: Level; children: ReactNode }) {
  const H = HEADINGS[level === 1 ? 2 : 4];
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2 rounded-md border p-4">
      <H id={id} className="flex items-baseline gap-2 font-heading text-[1.0625rem] leading-6 font-semibold">
        <span aria-hidden="true" className="inline-grid size-6 shrink-0 place-items-center rounded-full bg-primary font-sans text-xs text-primary-foreground">{n}</span>
        {title}
      </H>
      {children}
    </section>
  );
}

/** Why the printed page has no live Google part, for staff (fix round 1, M4); null when it loaded or no listing was chosen. */
export function liveMissing(live: LiveGoogle | "busy" | null): string | null {
  if (live === null) return null;
  if (live === "busy") return "Google's live data is not on this page: Google was read 10 times this minute. Reload in a minute to add it.";
  if (live.state === "ok" || live.state === "no_place") return null;
  if (live.state === "demo") return "Demo: Google data is not fetched for demo prospects.";
  if (live.state === "not_set_up") return "Google's live data is not on this page: it is not set up yet.";
  return "Google's live data is not on this page: Google did not answer. Reload to try again.";
}

/** The live Google strip (spec §5.10, §7): the nearby places and the live gaps, with the attribution and the date it was read. */
export function LiveStrip({ data, zone }: { data: LiveGoogle; zone: string }) {
  if (data.state !== "ok") return null;
  return (
    <section aria-labelledby="report-live" className="mt-4 flex flex-col gap-1.5 rounded-md border px-4 py-3">
      <h2 id="report-live" className="flex items-center gap-1.5 font-heading text-[1.0625rem] leading-6 font-semibold">
        <MapPin aria-hidden="true" className="size-4 shrink-0" />
        {`On Google Maps now: ${data.nearby.length} nearby ${data.nearby.length === 1 ? "place" : "places"} Google lists for "${data.term}"`}
      </h2>
      {data.nearby.length > 0 && (
        <ul className="grid gap-2 sm:grid-cols-3">
          {data.nearby.map((p) => (
            <li key={p.id} className="[overflow-wrap:anywhere]">
              {`${p.name}: ${p.rating === null ? "no rating" : `${p.rating.toFixed(1)} stars`} from ${p.reviews ?? 0} reviews, ${p.website ? "website listed" : "no website listed"}`}
            </li>
          ))}
        </ul>
      )}
      {data.findings.map((f) => (
        <p key={f.key} className="flex items-start gap-1.5 text-warning"><CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />Gap: {f.sentence}</p>
      ))}
      <p className="text-muted-foreground"><b className="font-medium text-foreground">Google Maps</b>{` · Google data shown live on ${formatDateTime(data.at, zone)}`}</p>
    </section>
  );
}

// The glance total's unit in the catalog's own words: " per seat", or " (Personal flat; others per user)" when it does not start with "per".
const unitWords = (unit: string | null) => (!unit ? "" : /^per /i.test(unit) ? ` ${unit}` : ` (${unit})`);

// `headingLevel` 1 on the printed page (its one h1); 3 inside the audit page, under its own h1 and the section's h2.
export function AuditReport({ report: r, live, actions, headingLevel = 1 }: { report: Report; live?: ReactNode; actions?: ReactNode; headingLevel?: Level }) {
  const Title = HEADINGS[headingLevel];
  const Sub = HEADINGS[headingLevel === 1 ? 2 : 4];
  const at = headingLevel === 1 ? "report" : "preview";
  const notCounted = r.save.filter((s) => !s.counted).length;
  const countedTools = r.save.filter((s) => s.counted).length;
  const largest = r.glance.largest_gain;
  // the headline is one of the gains shown; it says so when that gain rests on an assumption (fix round 1, I3)
  const headline = largest ? r.gains.find((g) => g.estimate.conservative.value === largest.conservative.value && g.estimate.base.value === largest.base.value) : undefined;
  const pageTwo = new Set(r.readiness?.sources ?? []);
  const pageOne = r.sources.flatMap((s, i) => (pageTwo.has(i + 1) ? [] : [{ s, n: i + 1 }]));
  return (
    <article data-sheet lang="en" className="flex min-w-0 flex-col rounded-xl border bg-card p-4 text-sm shadow-xs sm:p-8">
      {actions && <div data-print-hide className="mb-4 flex justify-end gap-2">{actions}</div>}
      <header className="flex flex-wrap justify-between gap-x-8 gap-y-2 border-b pb-4">
        <div className="min-w-0">
          <Title className="font-heading text-[1.625rem] leading-8 font-medium [overflow-wrap:anywhere]">{`Business check: ${r.business}`}</Title>
          <p className="text-muted-foreground [overflow-wrap:anywhere]">{[r.url.replace(/^https?:\/\//, "").replace(/\/$/, ""), r.city].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="sm:text-right">
          {/* the day the checks began: a person's checks are logged on later days, each dated in Sources (re-review R-2, EN407) */}
          <p>{`Checked from ${day(r.checked_on)}`}</p>
          <p className="text-muted-foreground">{`Prepared by ${r.prepared_by}`}</p>
        </div>
      </header>

      <section aria-label="At a glance" className="my-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-md border bg-muted px-4 py-3"><b className="block font-heading text-[1.375rem] leading-7 font-semibold">{`${r.glance.gaps} ${r.glance.gaps === 1 ? "gap" : "gaps"}`}</b>we saw</div>
        <div className="rounded-md border bg-muted px-4 py-3">
          <b className="block font-heading text-[1.375rem] leading-7 font-semibold">
            {r.glance.save ? `${money(r.glance.save)} a month${unitWords(r.save_total_unit)}` : countedTools > 0 ? `${countedTools} tools counted` : "No savings counted"}
          </b>
          {r.glance.save ? "counted savings, if you pay for it" : countedTools > 0 ? "priced in different units: see What you could save" : "from the tools we saw"}
          {notCounted > 0 ? ` (${notCounted} ${notCounted === 1 ? "tool" : "tools"} listed, not counted)` : ""}
        </div>
        <div className="rounded-md border bg-muted px-4 py-3">
          <b className="block font-heading text-[1.375rem] leading-7 font-semibold">{largest ? `${usd(largest.conservative.value)} to ${usd(largest.base.value)}` : "No gain shown"}</b>
          {largest ? `a month at stake (estimate${headline?.label === "Assumption" ? ", assumption" : ""}). Not a promise.` : "No estimate is shown for these gaps."}
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <Part n={1} id={`${at}-lack`} level={headingLevel} title="What you lack (what we saw)">
          {r.lacks.length === 0 ? <p className="text-muted-foreground">We saw no gap.</p> : (
            <ol className="flex flex-col gap-1.5">
              {r.lacks.map((l) => (
                <li key={l.n} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-1">
                  <span className="font-semibold text-muted-foreground">{`L${l.n}`}</span>
                  <span className="[overflow-wrap:anywhere]"><Sentence text={l.sentence} />{cite(l.source)}</span>
                </li>
              ))}
            </ol>
          )}
          {r.more > 0 && <p className="text-muted-foreground">{`${r.more} more ${r.more === 1 ? "gap" : "gaps"} on the audit.`}</p>}
        </Part>
        <Part n={2} id={`${at}-need`} level={headingLevel} title="What you need">
          <ol className="flex flex-col gap-1.5">
            {r.needs.map((n) => (
              <li key={n.sentence} className="grid grid-cols-[3.25rem_minmax(0,1fr)] gap-1">
                <span className="font-semibold text-muted-foreground">{n.lacks.map((x) => `L${x}`).join(", ")}</span>
                <span className="[overflow-wrap:anywhere]"><Sentence text={n.sentence} /></span>
              </li>
            ))}
          </ol>
        </Part>
        <Part n={3} id={`${at}-save`} level={headingLevel} title="What you could save">
          {r.save.length === 0 ? <p className="text-muted-foreground">We saw no priced tool on the site.</p> : (
            // a table wider than a phone scrolls inside its own box, which the keyboard can reach (fix round 1, M11)
            <div role="region" aria-label="Tools and prices" tabIndex={0} className="min-w-0 overflow-x-auto rounded-sm">
              <table className="w-full border-collapse text-[0.8125rem]">
                <caption className="pb-1 text-left text-muted-foreground">Tools we saw on your site, at their lowest list price. If you pay for it; your plan may differ.</caption>
                <thead><tr className="text-left"><th scope="col" className="py-1.5 pr-2">Tool</th><th scope="col" className="py-1.5 pr-2">Seen on</th><th scope="col" className="py-1.5 pr-2">Lowest list price</th><th scope="col" className="py-1.5">Counted?</th></tr></thead>
                <tbody>
                  {r.save.map((s) => (
                    <tr key={s.tool} className="border-t align-top">
                      <td className="py-1.5 pr-2 break-words">{s.tool}</td>
                      <td className="py-1.5 pr-2 break-words">{s.seen_on}</td>
                      <td className="py-1.5 pr-2">
                        {s.price ? showValue(s.price) : "Not in our price list"}{cite(s.price?.source)}{s.price?.kind === "assumption" ? " (assumption)" : ""}
                        {s.price && <span className="block text-[0.75rem] text-muted-foreground">{s.price_label}</span>}
                      </td>
                      <td className="py-1.5">
                        {s.counted
                          ? <span className="inline-flex items-center gap-1 text-success"><CircleCheck aria-hidden="true" className="size-3.5" />Counted</span>
                          : <span className="inline-flex items-start gap-1 text-muted-foreground"><CircleMinus aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />{`Not counted: ${s.reason}`}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Part>
        <Part n={4} id={`${at}-gain`} level={headingLevel} title="What you could gain (estimate)">
          <p className="text-muted-foreground">Money at stake (estimate). Not a promise. Never added together.</p>
          {r.gains.length === 0 ? <p className="text-muted-foreground">No estimate is shown.</p> : (
            <ol className="flex flex-col gap-1.5">
              {r.gains.map((g) => (
                <li key={g.key} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-1">
                  <span className="font-semibold text-muted-foreground">{`L${g.lack}`}</span>
                  <span className="[overflow-wrap:anywhere]">
                    <b className="font-medium">{`${g.need}:`}</b>{` ${usd(g.estimate.conservative.value)} to ${usd(g.estimate.base.value)} a month. ${g.formula}.`}
                    {cite(g.sources)}{` ${g.label}.`}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Part>
      </div>

      {live}

      <footer className="mt-4 flex flex-col gap-1.5 text-[0.8125rem]">
        <p>{r.method}</p>
        {r.not_checked.length > 0 && <p className="text-muted-foreground">{`Not checked: ${r.not_checked.join("; ")}.`}</p>}
        {/* page 1's own sources and the evidence page's, each by its own number: page 2 lists its own (AR-4b, C373); no heading when none
            is page 1's (fix round 1, M3) */}
        {pageOne.length > 0 && (
          <>
            <Sub className="font-heading text-[0.9375rem] font-semibold">Sources</Sub>
            <ol className="list-decimal pl-5 sm:columns-2 sm:gap-8">
              {pageOne.map(({ s, n }) => <li key={n} value={n} className="break-inside-avoid [overflow-wrap:anywhere]">{sourceLine(s)}</li>)}
            </ol>
          </>
        )}
      </footer>

      {r.readiness && <ReadinessPage part={r.readiness} business={r.business} preparedBy={r.prepared_by} sources={r.sources} at={at} level={headingLevel} />}

      {r.evidence_page && r.evidence_page.length > 0 && (
        <section data-evidence-page aria-labelledby={`${at}-all`} className="mt-6 flex flex-col gap-2 border-t pt-4">
          <Sub id={`${at}-all`} className="font-heading text-[1.0625rem] font-semibold">All findings and evidence</Sub>
          <ol className="flex flex-col gap-1.5">
            {r.evidence_page.map((l, i) => <li key={i} className="[overflow-wrap:anywhere]">{l.sentence}{cite(l.source)}</li>)}
          </ol>
        </section>
      )}
    </article>
  );
}
