"use client";

import { PenLine } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, type Ref, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { LINK_COPY } from "@/lib/funding/link-copy";
import type { LinkAuthorization } from "@/lib/vault/link";
import { AgreementPoints, firstBadInitials } from "../fee-agreement-sign";
import { post } from "../link-post";
import { StepDots } from "./apply-frame";

// What the sign route's refusal codes say, in the page's own words (FC32: never the route's text).
const REFUSED: Record<string, string> = {
  invalid: LINK_COPY.signBoxes,
  // Task F1-11 part B (M2): the page loads the boxes by itself, so it never says to open the page again; fix round 1 (B4): neutral until the
  // reload shows whether a box was added (boxesWords)
  BOXES: LINK_COPY.signBoxesChanged,
  E_RECORDS: LINK_COPY.signERecords,
  NAME: LINK_COPY.signName,
  CLOSED: LINK_COPY.signClosed,
  SIGNED: LINK_COPY.signSigned,
  CHANGED: LINK_COPY.signChanged, // C472
  INITIALS: LINK_COPY.signInitials, // F2-B
};
const CONTROL = /\p{Cc}/u;

/**
 * A refusal of Sign and send: its words (the page's own), the field it points to, and whether the page loads its lines again. CHANGED
 * (C472) and BOXES do (Task F1-11, C478: a box added after the page loaded is shown, unticked, before the page can sign).
 */
export function signRefusal(code: string | undefined, message: string): { words: string; field: string | null; reload: boolean } {
  return {
    words: (code && REFUSED[code]) || message,
    field: code === "E_RECORDS" ? "sign-erecords" : code === "NAME" ? "sign-name" : code === "INITIALS" ? "sign-initials-1" : null,
    reload: code === "CHANGED" || code === "BOXES",
  };
}

/** Fix round 1 (EN771, B4): after a BOXES reload, "a box was added" only when it added one; else the page changed, read the boxes again. */
export const boxesWords = (added: readonly string[]): string => (added.length > 0 ? LINK_COPY.signBoxAdded : LINK_COPY.signBoxesChanged);

// Step 5, Review and sign (Task F1-4, funding spec §12, §17.4, §20): "Application for business funding" as a page, with the business and the
// amount and Review answers; the boxes (each the link's own permission, in its published words, with its scope in words); the one e-records
// box, whose "What this means" shows exactly `disclosure` (portal signing's own, version 3: its SHA-256 is the consent signing records, C425,
// C448); the typed full name in the script face over a rule labelled "Signature: type your full name"; the date; the small print; Sign and
// send, which posts to /d/<token>/sign (lane 1). Signed, the server draws the page again as the file. Task F1-10 (C460): Review answers holds
// the application's own words as its PDF prints them (owners and shares, identity numbers as their last 4, the certification), the lines the
// sign route keeps with the signature, and the certification stands by the signature; while the page reloads them (`waiting`), Sign and send
// waits, so no one signs words the page did not show. Task F1-8 (C472): the form carries `shown`, the hash page.tsx made of exactly the lines
// it renders here, posted with Sign and send; the route refuses a page whose lines changed since (409 CHANGED), and `onChanged` loads them again.
// Task F1-11 (C478): so does a refusal for a box the page does not show (400 BOXES). Part B (F1-11's review M2, WCAG 3.3.1): once the page
// has loaded again, the box it added is marked (aria-invalid) and takes focus, its words and the status line read with it; the ticks and the
// typed name stay, as the boxes are uncontrolled and the step stays mounted.
export function SignStep({
  titleRef,
  heading,
  document,
  certification,
  boxes,
  disclosure,
  today,
  shown,
  waiting = false,
  step = 5,
  total = 5,
  onBack,
  onChanged,
  identity,
}: {
  titleRef: Ref<HTMLHeadingElement>;
  heading: string; // "Brightline Plumbing LLC · $60,000"
  document: readonly string[]; // the application's lines, as its PDF prints them (C460)
  certification: string; // its certification, shown again by the signature
  boxes: LinkAuthorization[];
  disclosure: readonly string[];
  today: string;
  shown: string; // shownHash(document, disclosure), made on the server (C472)
  waiting?: boolean; // the page is loading the application's words again
  step?: number; // F2-C2: on an owner's link, step 3 of 3
  total?: number;
  onBack: () => void;
  onChanged: () => void; // the route said the page's lines or boxes changed: load them again
  identity?: ReactNode; // ES-2a fix round 1 (item 1): the emailed code step (drawn on the server), shown before the form
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ text: string; error: boolean } | null>(null);
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [shownBefore, setShownBefore] = useState<ReadonlySet<number> | null>(null); // the boxes shown when the route answered BOXES
  const formRef = useRef<HTMLFormElement>(null);
  const open = boxes.filter((box) => !box.done && box.scope);
  // M2: the boxes the reload added, once it is done
  const added = shownBefore && !waiting ? open.filter((box) => !shownBefore.has(box.requestId)).map((box) => `sign-box-${box.requestId}`) : [];
  const first = added[0] ?? null;
  useEffect(() => {
    if (!shownBefore || waiting) return;
    // the added box, else (none could be added: a box the page cannot agree to) the first box still to tick, never the page's body
    const form = formRef.current;
    (form?.querySelector<HTMLElement>(first ? `#${first}` : 'input[type="checkbox"][name="requestIds"]:not(:checked)') ?? form?.querySelector<HTMLElement>('button[type="submit"]'))?.focus();
  }, [shownBefore, waiting, first]);

  function stop(text: string, field: string | null) {
    setResult({ text, error: true });
    setMarked(new Set(field ? [field] : []));
    setShownBefore(null); // a later refusal says its own words
    if (field) queueMicrotask(() => formRef.current?.querySelector<HTMLElement>(`#${field}`)?.focus());
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const ticked = data.getAll("requestIds").map(Number);
    const name = String(data.get("name") ?? "").trim();
    const missing = open.find((box) => !ticked.includes(box.requestId));
    if (missing) return stop(LINK_COPY.signBoxes, `sign-box-${missing.requestId}`);
    // F2-B: the fee agreement's initials, one next to each of its 7 points
    const agreement = open.find((box) => box.agreement);
    const initials = data.getAll("initials").map((v) => String(v).trim());
    const bad = agreement ? firstBadInitials(initials, agreement.clauses?.length ?? 0) : null;
    if (bad) return stop(LINK_COPY.signInitials, bad);
    if (!data.has("eRecords")) return stop(LINK_COPY.signERecords, "sign-erecords");
    if (!name || name.length > 200 || CONTROL.test(name)) return stop(LINK_COPY.signName, "sign-name");
    setBusy(true);
    setMarked(new Set());
    setShownBefore(null);
    setResult(null);
    const answer = await post("/sign", { requestIds: ticked, eRecords: true, name, shown: String(data.get("shown")), ...(agreement && { initials }) }, LINK_COPY.signFailed);
    if (!answer.ok) {
      setBusy(false);
      const refused = signRefusal(answer.code, answer.message);
      if (refused.reload) onChanged();
      stop(refused.words, refused.field);
      if (answer.code === "BOXES") setShownBefore(new Set(boxes.map((box) => box.requestId)));
      return;
    }
    setResult({ text: LINK_COPY.signDone, error: false });
    router.refresh(); // the application is signed: the server draws the file view
  }

  const is = (field: string) => (marked.has(field) || added.includes(field) ? true : undefined);
  const form = (
    <form
      ref={formRef}
      method="post"
      onSubmit={onSubmit}
      noValidate
      aria-labelledby="apply-step-title"
      className="flex min-w-0 flex-col gap-5 rounded-sm bg-white p-8 text-[oklch(0.205_0.032_262)] shadow-[0_2px_4px_oklch(0.205_0.032_262/0.06),0_18px_36px_-14px_oklch(0.205_0.032_262/0.22)] max-md:p-5"
    >
      <StepDots current={step} total={total} />
      <input type="hidden" name="shown" value={shown} />
      <div className="flex flex-col gap-2 border-b border-current pb-3">
        <h2 id="apply-step-title" ref={titleRef} tabIndex={-1} className="font-heading text-[1.625rem] leading-8 font-medium">
          {LINK_COPY.signTitle}
        </h2>
      </div>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 text-[0.8125rem] text-[oklch(0.45_0.02_262)]">
        <span>{heading}</span>
        <details className="group w-full sm:w-auto">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium underline underline-offset-4 sm:min-h-6 sm:justify-end">{LINK_COPY.reviewAnswers}</summary>
          <div className="mt-2 flex flex-col gap-1 rounded-md border p-3 text-sm text-[oklch(0.205_0.032_262)] [overflow-wrap:anywhere]">
            {document.map((line, i) => (
              <p key={i} className="whitespace-pre-line">
                {line}
              </p>
            ))}
          </div>
        </details>
      </div>
      <ul className="flex flex-col">
        {boxes.map((box) => {
          const id = `sign-box-${box.requestId}`;
          // F2-B (§5.2 (c), §5.4): the fee agreement is initialled point by point, not ticked; it is signed with the same name
          if (box.agreement && !box.done) {
            return (
              <li key={box.requestId} className="flex flex-col gap-1 border-b py-3 text-sm leading-[1.375rem]">
                <input type="hidden" name="requestIds" value={box.requestId} />
                <h3 id={`${id}-title`} className="font-semibold">
                  {box.title}
                </h3>
                <p className="text-[oklch(0.45_0.02_262)]">{LINK_COPY.agreementLead}</p>
                <AgreementPoints clauses={box.clauses ?? []} marked={marked} />
                {box.scope && box.scope.details.length > 0 && (
                  <dl className="mt-2 grid gap-x-3 text-[0.8125rem] sm:grid-cols-[auto_1fr]">
                    {box.scope.details.map((line) => (
                      <div key={line.label} className="contents">
                        <dt className="text-[oklch(0.45_0.02_262)]">{line.label}</dt>
                        <dd className="font-medium">{line.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </li>
            );
          }
          return (
            <li key={box.requestId} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-3 border-b py-3 text-sm leading-[1.375rem]">
              {!box.done && box.scope ? (
                <input
                  id={id}
                  type="checkbox"
                  name="requestIds"
                  value={box.requestId}
                  aria-labelledby={`${id}-title`}
                  aria-describedby={`${id}-text sign-status`}
                  aria-invalid={is(id)}
                  className="mt-0.5 size-5 aria-invalid:outline-2 aria-invalid:outline-offset-2 aria-invalid:outline-destructive"
                />
              ) : (
                <span aria-hidden="true" />
              )}
              <div className="flex min-w-0 flex-col gap-1">
                <label id={`${id}-title`} htmlFor={!box.done && box.scope ? id : undefined} className="font-semibold">
                  {box.title}
                </label>
                <p id={`${id}-text`} className="whitespace-pre-line">
                  {box.body}
                </p>
                {box.scope && [...box.scope.details, ...box.scope.figures].length > 0 && (
                  <dl className="grid gap-x-3 text-[0.8125rem] sm:grid-cols-[auto_1fr]">
                    {[...box.scope.details, ...box.scope.figures].map((line) => (
                      <div key={line.label} className="contents">
                        <dt className="text-[oklch(0.45_0.02_262)]">{line.label}</dt>
                        <dd className="font-medium">{line.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                {box.done && <p className="font-medium">{LINK_COPY.agreed}</p>}
                {!box.done && !box.scope && <p>{LINK_COPY.cannotAgree}</p>}
              </div>
            </li>
          );
        })}
        <li className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-3 border-b py-3 text-sm leading-[1.375rem]">
          <input id="sign-erecords" type="checkbox" name="eRecords" aria-describedby="sign-status" aria-invalid={is("sign-erecords")} className="mt-0.5 size-5 aria-invalid:outline-2 aria-invalid:outline-offset-2 aria-invalid:outline-destructive" />
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor="sign-erecords" className="font-semibold">
              {LINK_COPY.eRecords}
            </label>
            <details id="sign-disclosure">
              <summary className="flex min-h-11 cursor-pointer items-center underline underline-offset-4 sm:min-h-6">{LINK_COPY.eRecordsMore}</summary>
              <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-5">
                {disclosure.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </details>
          </div>
        </li>
      </ul>
      <p className="text-sm font-medium">{certification}</p>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-6 gap-y-1 max-sm:grid-cols-1">
        <div className="flex min-w-0 flex-col">
          <input
            id="sign-name"
            name="name"
            type="text"
            autoComplete="name"
            maxLength={200}
            aria-describedby="sign-status"
            aria-invalid={is("sign-name")}
            className="h-14 w-full min-w-0 border-0 border-b-[1.5px] border-current bg-transparent px-1 font-heading text-4xl italic outline-offset-2 aria-invalid:border-destructive"
          />
          <label htmlFor="sign-name" className="text-xs text-[oklch(0.45_0.02_262)]">
            {LINK_COPY.signature}
          </label>
        </div>
        <div className="flex flex-col">
          <p className="border-b-[1.5px] border-current pb-1.5 text-[0.9375rem]">{today}</p>
          <span className="text-xs text-[oklch(0.45_0.02_262)]">{LINK_COPY.signDate}</span>
        </div>
      </div>
      <p className="text-[0.8125rem] text-[oklch(0.45_0.02_262)]">{LINK_COPY.smallPrint}</p>
      <p id="sign-status" role="status" className={result?.error ? "text-sm font-medium text-destructive" : "text-sm font-medium"}>
        {shownBefore && !waiting ? boxesWords(added) : result?.text}
      </p>
      <div className="flex items-center justify-between gap-3 max-sm:flex-col-reverse max-sm:items-stretch">
        <Button type="button" variant="ghost" onClick={onBack} className="max-sm:h-11">
          {LINK_COPY.back}
        </Button>
        <Button type="submit" size="lg" disabled={busy || waiting} className="max-sm:h-11">
          <PenLine aria-hidden="true" />
          {busy ? LINK_COPY.signing : LINK_COPY.signSend}
        </Button>
      </div>
    </form>
  );
  // one grid item, so the step frame's layout is unchanged
  return identity ? (
    <div className="flex min-w-0 flex-col gap-5">
      {identity}
      {form}
    </div>
  ) : (
    form
  );
}
