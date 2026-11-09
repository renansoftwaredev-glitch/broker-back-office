"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { HQ_WORDS } from "@/components/funding/hq/words";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { startProgram } from "@/lib/actions/programs";
import { PROGRAM_WORDS } from "@/lib/funding/lenders";

// "Next lender to join" (Task F1-9, funding spec §17.2 item 7): the first program in Programs' "Open now" group (its entry gates met by the
// broker profile) whose application is not started, with Start the application (Programs' own action: it tracks the application as a
// deal and marks the lender as applying) and how many more are open on Programs. MC's "and 4 of this year's declined files fit its stated
// rules" waits for phase 3 (§17.6 R11). The pressed button goes with the program, so focus moves to the result line.
export function NextLender({ clientId, program, more }: { clientId: number; program: { id: number; name: string; lender: string } | null; more: number }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [result, setResult] = useState("");
  const resultRef = useRef<HTMLParagraphElement>(null);
  const programs = `/clients/${clientId}/funding/programs`;

  async function start(id: number) {
    setResult("");
    if (await submit(() => startProgram({ program_id: id }))) {
      setResult(PROGRAM_WORDS.started);
      resultRef.current?.focus();
      router.refresh();
    }
  }

  return (
    <div className="flex flex-col gap-2 border-t pt-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        {program ? (
          <p className="min-w-0 flex-1 basis-80 text-[0.9375rem] leading-6">
            <b className="font-heading text-lg font-medium">{`Next lender to join: ${program.lender}.`}</b> {HQ_WORDS.joinLead}
          </p>
        ) : (
          <p className="meta min-w-0 flex-1 basis-80">{HQ_WORDS.joinNone}</p>
        )}
        {program && (
          <Button type="button" disabled={busy} aria-label={`${HQ_WORDS.join}: ${program.name}`} onClick={() => void start(program.id)} className="max-md:h-11 max-md:w-full">
            {HQ_WORDS.join}
          </Button>
        )}
        <AppLink href={programs} className="inline-flex min-h-6 items-center text-sm">
          {more > 0 ? `${more} more on Programs` : "See Programs"}
        </AppLink>
      </div>
      <FormError id="next-lender-error" message={error} />
      <p ref={resultRef} role="status" tabIndex={-1} className="text-sm empty:sr-only">
        {result}
      </p>
    </div>
  );
}
