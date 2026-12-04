"use client";

import { PenLine } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { initialsProblem, MAX_INITIALS } from "@/lib/funding/fee-agreement";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { post } from "./link-post";

const INK_SOFT = "text-[oklch(0.45_0.02_262)]";
const CONTROL = /\p{Cc}/u;

/**
 * The Fee Agreement's 7 points (F2-B, funding F-2 spec §5.2 (c), §5.4), word for word, each with "Your initials" beside it (under it on a
 * phone): the inputs are named `initials`, in order, so the form posts them as the sign route reads them. `marked`: the ids of the ones a
 * refusal points to. Step 5 and the Sign stop share it. `clauses`: the published agreement's points (broker P0 Task 13).
 */
export function AgreementPoints({ clauses, marked }: { clauses: readonly string[]; marked: ReadonlySet<string> }) {
  return (
    <ol className="flex flex-col">
      {clauses.map((clause, i) => {
        const id = `sign-initials-${i + 1}`;
        return (
          <li key={id} className="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 border-b py-3 text-sm leading-[1.375rem] max-sm:grid-cols-[1.75rem_minmax(0,1fr)]">
            <span aria-hidden="true" className="font-semibold tabular-nums">{`${i + 1}.`}</span>
            <p id={`${id}-text`} className="min-w-0">
              <span className="sr-only">{LINK_COPY.agreementPoint.replace("{n}", String(i + 1))}: </span>
              {clause}
            </p>
            <div className="flex flex-col gap-0.5 max-sm:col-start-2">
              <label htmlFor={id} className="text-xs font-medium">
                {LINK_COPY.agreementInitials}
                <span className="sr-only">{`, ${LINK_COPY.agreementPoint.replace("{n}", String(i + 1)).toLowerCase()}`}</span>
              </label>
              <input
                id={id}
                name="initials"
                type="text"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={MAX_INITIALS}
                aria-describedby={`${id}-hint ${id}-text sign-status`}
                aria-invalid={marked.has(id) || undefined}
                className="h-11 w-24 border-0 border-b-[1.5px] border-current bg-transparent px-1 font-heading text-xl italic outline-offset-2 aria-invalid:border-destructive"
              />
              <span id={`${id}-hint`} className={`text-xs ${INK_SOFT}`}>
                {LINK_COPY.agreementInitialsHint}
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** The first point whose initials are missing or not ones the agreement can print, as its input's id; null when all 7 are. */
export function firstBadInitials(initials: readonly string[], points: number): string | null {
  const bad = Array.from({ length: points }, (_, i) => initialsProblem(initials[i] ?? "")).indexOf(true);
  return bad === -1 ? null : `sign-initials-${bad + 1}`;
}

// What the sign route's refusals say on the Sign stop, in the page's own words (FC32).
const REFUSED: Record<string, string> = {
  INITIALS: LINK_COPY.signInitials,
  E_RECORDS: LINK_COPY.signERecordsAgreement,
  NAME: LINK_COPY.signName,
  CLOSED: LINK_COPY.agreementClosed,
  SIGNED: LINK_COPY.agreementSigned,
  CHANGED: LINK_COPY.agreementChanged,
  BOXES: LINK_COPY.agreementChanged,
};

/**
 * The Sign stop (§5.2 (c)): on a link that asks the fee agreement and no application to sign (Ask Dana's, or after the application), the
 * agreement alone: its 7 points initialled, the e-records box with exactly `disclosure` (signing's consent hashes it), the typed full name
 * and the day; Sign the fee agreement posts to /d/<token>/sign with `shown`, the hash page.tsx made of the points and the disclosure.
 */
export function FeeAgreementSign({ requestId, clauses, disclosure, today, shown, headingClass, identity }: {
  requestId: number;
  clauses: readonly string[];
  disclosure: readonly string[];
  today: string;
  shown: string;
  headingClass: string;
  identity?: ReactNode; // ES-2a fix round 1 (item 1): the emailed code step (drawn on the server), shown before the form
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [result, setResult] = useState<{ text: string; error: boolean } | null>(null);
  // EN901 (M10): once signed, the page is drawn again without this stop; focus then goes to What you signed, which now holds the agreement
  const done = useRef(false);
  useEffect(
    () => () => {
      if (done.current) setTimeout(() => document.getElementById("file-signed")?.focus(), 0);
    },
    [],
  );

  function stop(text: string, field: string | null) {
    setResult({ text, error: true });
    setMarked(new Set(field ? [field] : []));
    if (field) queueMicrotask(() => formRef.current?.querySelector<HTMLElement>(`#${field}`)?.focus());
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const initials = data.getAll("initials").map((v) => String(v).trim());
    const name = String(data.get("name") ?? "").trim();
    const bad = firstBadInitials(initials, clauses.length);
    if (bad) return stop(LINK_COPY.signInitials, bad);
    if (!data.has("eRecords")) return stop(LINK_COPY.signERecordsAgreement, "agreement-erecords");
    if (!name || name.length > 200 || CONTROL.test(name)) return stop(LINK_COPY.signName, "agreement-name");
    setBusy(true);
    setMarked(new Set());
    setResult(null);
    const answer = await post("/sign", { requestIds: [requestId], eRecords: true, name, initials, shown }, LINK_COPY.agreementFailed);
    setBusy(false);
    if (!answer.ok) {
      const field = answer.code === "INITIALS" ? "sign-initials-1" : answer.code === "E_RECORDS" ? "agreement-erecords" : answer.code === "NAME" ? "agreement-name" : null;
      stop((answer.code && REFUSED[answer.code]) || answer.message, field);
      if (answer.code === "CHANGED" || answer.code === "BOXES") router.refresh();
      return;
    }
    setResult({ text: LINK_COPY.agreementDone, error: false });
    done.current = true;
    router.refresh(); // signed: the page draws What you signed again
  }

  return (
    <section aria-labelledby="agreement-step" className="flex flex-col gap-5">
      <h2 id="agreement-step" className={headingClass}>
        {LINK_COPY.agreementStep}
      </h2>
      {identity}
      <form
        ref={formRef}
        method="post"
        onSubmit={onSubmit}
        noValidate
        aria-labelledby="agreement-title"
        className="flex w-full max-w-3xl min-w-0 flex-col gap-5 rounded-sm bg-white p-8 text-[oklch(0.205_0.032_262)] shadow-[0_2px_4px_oklch(0.205_0.032_262/0.06),0_18px_36px_-14px_oklch(0.205_0.032_262/0.22)] max-md:p-5"
      >
        <div className="flex flex-col gap-1 border-b border-current pb-3">
          <h3 id="agreement-title" className="font-heading text-[1.625rem] leading-8 font-medium">
            {LINK_COPY.agreementTitle}
          </h3>
          <p className={`text-sm ${INK_SOFT}`}>{LINK_COPY.agreementLead}</p>
        </div>
        <AgreementPoints clauses={clauses} marked={marked} />
        <div className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-3 text-sm leading-[1.375rem]">
          <input id="agreement-erecords" type="checkbox" name="eRecords" aria-describedby="sign-status" aria-invalid={marked.has("agreement-erecords") || undefined} className="mt-0.5 size-5 aria-invalid:outline-2 aria-invalid:outline-offset-2 aria-invalid:outline-destructive" />
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor="agreement-erecords" className="font-semibold">
              {LINK_COPY.agreementERecords}
            </label>
            <details>
              <summary className="flex min-h-11 cursor-pointer items-center underline underline-offset-4 sm:min-h-6">{LINK_COPY.eRecordsMore}</summary>
              <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-5">
                {disclosure.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </details>
          </div>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-6 gap-y-1 max-sm:grid-cols-1">
          <div className="flex min-w-0 flex-col">
            <input
              id="agreement-name"
              name="name"
              type="text"
              autoComplete="name"
              maxLength={200}
              aria-describedby="sign-status"
              aria-invalid={marked.has("agreement-name") || undefined}
              className="h-14 w-full min-w-0 border-0 border-b-[1.5px] border-current bg-transparent px-1 font-heading text-4xl italic outline-offset-2 aria-invalid:border-destructive"
            />
            <label htmlFor="agreement-name" className={`text-xs ${INK_SOFT}`}>
              {LINK_COPY.agreementFullName}
            </label>
          </div>
          <div className="flex flex-col">
            <p className="border-b-[1.5px] border-current pb-1.5 text-[0.9375rem]">{today}</p>
            <span className={`text-xs ${INK_SOFT}`}>{LINK_COPY.signDate}</span>
          </div>
        </div>
        <p id="sign-status" role="status" className={result?.error ? "text-sm font-medium text-destructive" : "text-sm font-medium"}>
          {result?.text}
        </p>
        <Button type="submit" size="lg" disabled={busy} className="self-end max-sm:h-11 max-sm:self-stretch">
          <PenLine aria-hidden="true" />
          {busy ? LINK_COPY.signing : LINK_COPY.agreementSign}
        </Button>
      </form>
    </section>
  );
}
