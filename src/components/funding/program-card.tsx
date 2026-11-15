"use client";

import { ChevronRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { ApplicationPack } from "@/components/funding/application-pack";
import { LenderStatusText } from "@/components/funding/lender-form";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { markProgramSubmitted, startProgram } from "@/lib/actions/programs";
import { formatDateTime } from "@/lib/format";
import { BEFORE_SUBMITTED, dayWords, followUpWords, NOT_STATED, type PackAnswer, PRODUCTS_HEADING, PROGRAM_WORDS, replyWords } from "@/lib/funding/lenders";
import type { LenderStatus } from "@/lib/funding/match";

// The broker's computed figures (figureItems) as one compact summary row (UI-1, EN858): each label and its value side by side, wrapping on
// a narrow screen; `children`: a short note under it.
export function FigureRow({ figures, children }: { figures: [string, string][]; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dl className="flex flex-wrap items-baseline gap-x-6 gap-y-1.5 text-sm">
        {figures.map(([label, value]) => (
          <div key={label} className="flex items-baseline gap-1.5">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {children && <p className="meta">{children}</p>}
    </div>
  );
}

export type ProgramCardData = {
  id: number;
  key: string;
  name: string;
  lender: string;
  lenderStatus: LenderStatus;
  hasActiveAgreement: boolean;
  url: string | null;
  verified_on: string | null;
  products: string[];
  reply_hours: number | null;
  reply_text: string | null;
  reply_source: string | null;
  method: string | null;
  gaps: string[]; // each unmet gate in words (gateGap); [] when every gate is met or none is published
  answers: PackAnswer[];
  deal: { id: number; stageKey: string; stageName: string } | null; // the tracker deal, once the application is started
};

const https = (url: string | null): url is string => url !== null && /^https:\/\/\S+$/i.test(url);
const link = "underline underline-offset-4 hover:no-underline [overflow-wrap:anywhere]";

// One program on the hub as a row (Funding Task 22, spec §5.2; Task 98-3 review m2): its name (a button that opens its details in place),
// its lender with the lender's status words, how many of its requirements (entry gates) are met, the products the research lists for its lender (never
// claimed for the program's own page, Task 19 M3) and its application (Start, then its tracker deal and Mark submitted). The details: what is
// missing in words, its source and the day it was last verified, the stated reply time or "not stated", how to apply and the application
// pack (the products are on the row). Its id is the anchor "see how to join" links to from other pages (with ?program=, which opens it);
// on the row itself that link goes to its How to apply line. `open`: the details start open.
export function ProgramRow({ clientId, timeZone, canOpen, kit, program: p, gates, open: initial = false }: {
  clientId: number;
  timeZone: string;
  canOpen: boolean;
  kit: { id: number; file_name: string }[];
  program: ProgramCardData;
  gates: string; // "2 of 4 requirements met", "Every requirement met" or "Requirements not published"
  open?: boolean;
}) {
  const [open, setOpen] = useState(initial);
  const joining = useRef(false); // "see how to join" was pressed: once the details are open, go to How to apply
  const id = `program-${p.key}`;
  useEffect(() => {
    if (!open || !joining.current) return;
    joining.current = false;
    const line = document.getElementById(`${id}-apply`);
    line?.scrollIntoView({ block: "center" });
    line?.focus({ preventScroll: true });
  }, [open, id]);
  return (
    <li id={id} className="scroll-mt-20">
      <div className="grid gap-x-5 gap-y-1.5 px-4 py-3 md:grid-cols-[minmax(0,1.6fr)_10.5rem_minmax(0,1.2fr)_minmax(0,1.2fr)] md:items-start md:px-5">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 id={`${id}-name`} className="text-[0.9375rem] leading-5 font-semibold [overflow-wrap:anywhere]">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={`${id}-details`}
              onClick={() => setOpen(!open)}
              className="-ml-1 inline-flex min-h-6 items-start gap-1 rounded-sm px-1 text-left hover:underline hover:underline-offset-4"
            >
              <ChevronRight aria-hidden="true" className={`mt-0.5 size-4 shrink-0 transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
              {p.name}
            </button>
          </h3>
          {/* fix round 1, M7 (restored in Task 98-3 fix round 2): "see how to join" leads to this program's own How to apply line; the
              details hold it, so the link opens them first, then brings the line into view and focus */}
          <span
            className="meta pl-5"
            onClickCapture={(event) => {
              if (!(event.target instanceof Element) || !event.target.closest(`a[href="#${id}-apply"]`)) return;
              event.preventDefault();
              joining.current = true;
              setOpen(true);
            }}
          >
            {p.lender}: <LenderStatusText status={p.lenderStatus} hasActiveAgreement={p.hasActiveAgreement} joinHref={`#${id}-apply`} />
          </span>
        </div>
        <span className="text-sm max-md:pl-5">{gates}</span>
        <span className="meta [overflow-wrap:anywhere] max-md:pl-5">
          <span className="sr-only">{`${PRODUCTS_HEADING}: `}</span>
          {p.products.length > 0 ? p.products.join(", ") : NOT_STATED}
        </span>
        <div className="max-md:pl-5">
          <Tracker clientId={clientId} timeZone={timeZone} program={p} />
        </div>
      </div>
      <div id={`${id}-details`} hidden={!open} aria-labelledby={`${id}-name`} role="region" className="border-t bg-surface-2">
        <div className="flex flex-col gap-3 px-4 py-3 text-sm md:px-5 md:pl-10">
          {p.gaps.length > 0 && (
            <div className="flex flex-col gap-1">
              <p id={`${id}-missing`} className="font-medium">
                {PROGRAM_WORDS.missing}
              </p>
              <ul aria-labelledby={`${id}-missing`} className="list-disc pl-5">
                {p.gaps.map((gap) => (
                  <li key={gap}>{gap}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex flex-col gap-1">
            <p>
              Source:{" "}
              {https(p.url) ? (
                <a href={p.url} rel="noopener noreferrer" className={link}>
                  {p.url}
                </a>
              ) : (
                (p.url ?? NOT_STATED)
              )}
              <span className="text-muted-foreground">{` · Last verified ${p.verified_on ? dayWords(p.verified_on) : NOT_STATED}`}</span>
            </p>
            <p>
              Reply time: {replyWords(p.reply_hours, p.reply_text)}
              {https(p.reply_source) && (
                <>
                  {" "}
                  (
                  <a href={p.reply_source} rel="noopener noreferrer" aria-label={`Reply time source for ${p.name}`} className={link}>
                    source
                  </a>
                  )
                </>
              )}
            </p>
            <p id={`${id}-apply`} tabIndex={-1} className="scroll-mt-24 rounded-sm">
              How to apply: {p.method ?? NOT_STATED}
            </p>
          </div>
          {p.answers.length > 0 && <ApplicationPack clientId={clientId} programKey={p.key} answers={p.answers} kit={kit} canOpen={canOpen} />}
        </div>
      </div>
    </li>
  );
}

// Start the application (its tracker deal at Applying), then Mark submitted once it is sent on the lender's site. The pressed button is
// gone after each, so focus moves to the result line.
function Tracker({ clientId, timeZone, program: p }: { clientId: number; timeZone: string; program: ProgramCardData }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [result, setResult] = useState("");
  const resultRef = useRef<HTMLParagraphElement>(null);
  const done = (words: string) => {
    setResult(words);
    resultRef.current?.focus();
    router.refresh();
  };

  async function start() {
    setResult("");
    if (await submit(() => startProgram({ program_id: p.id }))) done(PROGRAM_WORDS.started);
  }
  async function markSubmitted() {
    setResult("");
    const marked = await submit(() => markProgramSubmitted({ program_id: p.id }));
    if (marked) done(`Marked submitted. Follow-up due ${marked.due_at ? formatDateTime(marked.due_at, timeZone) : NOT_STATED}.`);
  }

  const open = p.deal !== null && (BEFORE_SUBMITTED as readonly string[]).includes(p.deal.stageKey);
  return (
    <div className="flex flex-col gap-1.5 text-sm">
      {p.deal === null ? (
        <div>
          {/* what it does is said once, at the top of the page (Task 98-3d) */}
          <Button type="button" variant="outline" disabled={busy} aria-label={`${PROGRAM_WORDS.start}: ${p.name}`} onClick={() => void start()}>
            {PROGRAM_WORDS.start}
          </Button>
        </div>
      ) : (
        <>
          <p>
            Application: <AppLink href={`/clients/${clientId}/opportunities/${p.deal.id}`}>{p.deal.stageName}</AppLink>
          </p>
          {open && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Button type="button" disabled={busy} aria-describedby={`program-${p.key}-submit`} onClick={() => void markSubmitted()}>
                {PROGRAM_WORDS.markSubmitted}
              </Button>
              <span id={`program-${p.key}-submit`} className="text-muted-foreground">
                {followUpWords(p.reply_hours, p.reply_text)}
              </span>
            </div>
          )}
        </>
      )}
      <FormError id={`program-${p.key}-error`} message={error} />
      <p ref={resultRef} role="status" tabIndex={-1} className="empty:sr-only">
        {result}
      </p>
    </div>
  );
}
