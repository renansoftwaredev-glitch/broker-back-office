"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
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

// One program on the hub (Funding Task 22, spec §5.2): what is missing in words, its source page and the day it was last verified, the
// products the research lists for its lender (never claimed for the program's own page, Task 19 M3), the stated reply time or "not
// stated", the application tracked as a deal, and the application pack. Its id is the anchor "see how to join" links to; on the card
// itself that link goes to its How to apply line (fix round 1, M7).
export function ProgramCard({ clientId, timeZone, canOpen, kit, program: p }: { clientId: number; timeZone: string; canOpen: boolean; kit: { id: number; file_name: string }[]; program: ProgramCardData }) {
  const id = `program-${p.key}`;
  return (
    <article id={id} aria-labelledby={`${id}-name`} className="flex scroll-mt-4 flex-col gap-3 rounded-md border p-4">
      <h3 id={`${id}-name`} className="font-medium break-words">
        {p.name}
      </h3>
      <p className="text-sm">
        {p.lender}: <LenderStatusText status={p.lenderStatus} hasActiveAgreement={p.hasActiveAgreement} joinHref={`#${id}-apply`} />
      </p>
      {p.gaps.length > 0 && (
        <div className="flex flex-col gap-1 text-sm">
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
      <div className="flex flex-col gap-1 text-sm">
        <p>
          Source:{" "}
          {https(p.url) ? (
            <a href={p.url} rel="noopener noreferrer" className={link}>
              {p.url}
            </a>
          ) : (
            (p.url ?? NOT_STATED)
          )}
        </p>
        <p>Last verified {p.verified_on ? dayWords(p.verified_on) : NOT_STATED}</p>
        <p>
          {PRODUCTS_HEADING}: {p.products.length > 0 ? p.products.join(", ") : NOT_STATED}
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
        <p id={`${id}-apply`} className="scroll-mt-4">How to apply: {p.method ?? NOT_STATED}</p>
      </div>
      <Tracker clientId={clientId} timeZone={timeZone} program={p} />
      {p.answers.length > 0 && <ApplicationPack clientId={clientId} programKey={p.key} answers={p.answers} kit={kit} canOpen={canOpen} />}
    </article>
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
    <div className="flex flex-col gap-2 border-t pt-3 text-sm">
      {p.deal === null ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Button type="button" variant="outline" disabled={busy} aria-describedby={`program-${p.key}-start`} onClick={() => void start()}>
            {PROGRAM_WORDS.start}
          </Button>
          <span id={`program-${p.key}-start`} className="text-muted-foreground">
            {PROGRAM_WORDS.startHint}
          </span>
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
      <p ref={resultRef} role="status" tabIndex={-1} className="min-h-5">
        {result}
      </p>
    </div>
  );
}
