"use client";

import { FileText } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { type OfferRow, offerRows, receivedLine } from "@/lib/funding/portal";
import { LINK_MAX_FILE_BYTES } from "@/lib/funding/thresholds";
import type { OfferView } from "@/lib/funding/offers";
import { fromBase64, seal, unseal } from "@/lib/vault/crypto";
import { documentContext, isPlainText, sniffType, type VaultClass } from "@/lib/vault/files";
import type { LinkAuthorization, LinkDocument, LinkView, ScopeLine } from "@/lib/vault/link";
import type { HeldGroup } from "./apply/held";
import { FeeAgreementSign } from "./fee-agreement-sign";
import { post } from "./link-post";
import { type OnRecordChoices, PortalFooter } from "./portal-footer";

// The client's half of the document link (/d/<token>, Funding Task 12): the link's steps (Task 36), each authorization as its own box under
// one Confirm, then what is needed, with an upload for each open item, then the offers, in the steps' order; then the closing line's count
// and the footer (Task F1-5a). A link with nothing asked says so instead (EN673 (6)). Every word comes from LINK_COPY or the records (FC32):
// a failure, Storage's and the network's included, shows one of the page's own strings, never the error's text (link-post.ts). Uploaded
// files are never shown back; the one file the page shows is an offer's disclosure (Task 25), opened from the vault. Task F1-5b: a funding
// file gets the file view instead (§13.2): the page's server-drawn top (the sentence, the specialist, the route), the sections with the
// current phase's first, What you signed, the closing line and the footer.

// Phone action buttons are 44 px tall (funding spec §17.7); 36 px from the small breakpoint up.
const ACTION = "max-sm:h-11";
// The file view's section headings, in look C's large serif (§17.3)
const FILE_H2 = "font-heading text-4xl leading-[2.75rem] font-medium tracking-[-0.015em] max-md:text-[1.75rem] max-md:leading-9";

const STATUS: Record<LinkDocument["status"], string> = {
  needed: LINK_COPY.statusNeeded,
  received: LINK_COPY.statusReceived,
  accepted: LINK_COPY.statusAccepted,
  replace: LINK_COPY.statusNeeded,
};

// The file view's extras for an item (Task F1-5b): its due date in words ("Due Nov 7") and the catalogue's helper line.
export type ItemExtra = { due: string | null; helper: string | null };

// `onUploaded`: optional, so a server page can show the item too (F2-J: an owner's photo ID after they signed)
export function DocumentItem({ item, onUploaded, extra }: { item: LinkDocument; onUploaded?: () => void; extra?: ItemExtra }) {
  const [received, setReceived] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const id = `document-${item.requestId}`;
  const state = received ? "received" : item.status;
  // the file view says a received file is with us until staff accept it, and when a needed one is due (§13.2)
  const chip = extra && state === "received" ? LINK_COPY.receivedIt : extra?.due && state === "needed" ? extra.due : STATUS[state];

  function stop(message: string) {
    setError(message);
    setStatus("");
    setBusy(false);
    fileRef.current?.focus();
  }

  // The file's type from its bytes, never its name or the browser's guess; a letter with no first bytes may be clean plain text (FC49).
  // The size is checked before the file is read. The server issues a data key for a new row; the file is sealed here under that row's
  // context (FR19) and goes straight to Storage, then the server checks it arrived.
  async function upload(file: File | undefined) {
    if (!file) return stop(LINK_COPY.uploadMissing);
    if (file.size === 0) return stop(LINK_COPY.uploadEmpty);
    if (file.size > LINK_MAX_FILE_BYTES) return stop(LINK_COPY.uploadSize);
    const sniffed = sniffType(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
    const mime = sniffed ?? (item.plainText && isPlainText(new Uint8Array(await file.arrayBuffer())) ? "text/plain" : null);
    if (!mime) return stop(item.plainText ? LINK_COPY.uploadTypeLetter : LINK_COPY.uploadType);

    setStatus(LINK_COPY.uploading);
    const begun = await post("/files", { requestId: item.requestId, mime, size: file.size }, LINK_COPY.uploadFailed);
    if (!begun.ok) return stop(begun.message);
    const { documentId, class: cls, url, key } = begun.data as { documentId: number; class: VaultClass; url: string; key: string };
    const sealed = await seal(fromBase64(key), new Uint8Array(await file.arrayBuffer()), documentContext(documentId, cls));
    // Straight to Storage's signed upload URL, whose token is the upload's only key (no session, no cookie): sealed bytes only, which the
    // bucket requires, and no cache may keep them (the headers uploadToSignedUrl sends for contentType octet-stream and cacheControl "0").
    const sent = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream", "Cache-Control": "max-age=0", "x-upsert": "false" },
      body: sealed as Uint8Array<ArrayBuffer>, // seal's bytes are a plain ArrayBuffer's
    }).catch(() => null);
    if (!sent?.ok) return stop(LINK_COPY.uploadFailed); // never Storage's own text (FC32)
    const done = await post(`/files/${documentId}`, {}, LINK_COPY.uploadFailed);
    if (!done.ok) return stop(done.message);

    setReceived(true);
    onUploaded?.();
    setBusy(false);
    setStatus(LINK_COPY.uploaded);
    titleRef.current?.focus(); // the form goes away with the button that had focus
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setStatus("");
    try {
      await upload(fileRef.current?.files?.[0]);
    } catch {
      stop(LINK_COPY.uploadFailed);
    }
  }

  return (
    <li className="card flex min-w-0 flex-col gap-3 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 ref={titleRef} tabIndex={-1} className="font-medium">
          {item.title}
        </h3>
        {state !== "replace" && <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-secondary-foreground">{chip}</span>}
      </div>
      {extra?.helper && <p className="meta">{extra.helper}</p>}
      {state === "replace" && <p className="text-sm">{`${LINK_COPY.replace} ${item.reason ?? ""}`}</p>}
      {(state === "needed" || state === "replace") && (
        <form method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-2">
          <label htmlFor={`${id}-file`} className="text-sm font-medium">
            {LINK_COPY.uploadLabel}
            <span className="sr-only">{`: ${item.title}`}</span>
          </label>
          <input
            ref={fileRef}
            id={`${id}-file`}
            name="file"
            type="file"
            accept={item.plainText ? ".pdf,.jpg,.jpeg,.png,.heic,.txt" : ".pdf,.jpg,.jpeg,.png,.heic"}
            aria-describedby={`${id}-status ${id}-help`}
            aria-invalid={error ? true : undefined}
            className="block w-full min-w-0 text-sm file:mr-3 file:min-h-9 max-sm:file:min-h-11 file:rounded-md file:border file:border-border file:bg-card file:px-3 file:text-sm file:font-medium aria-invalid:text-destructive"
          />
          <p id={`${id}-help`} className="meta">
            {item.plainText ? `${LINK_COPY.uploadHelp} ${LINK_COPY.uploadHelpLetter}` : LINK_COPY.uploadHelp}
          </p>
          <div>
            <Button type="submit" disabled={busy} className={ACTION}>
              {LINK_COPY.uploadButton}
              <span className="sr-only">{` ${item.title}`}</span>
            </Button>
          </div>
        </form>
      )}
      {/* progress, the result and a refusal, announced politely */}
      <p id={`${id}-status`} role="status" className={error ? "text-sm text-destructive" : "meta"}>
        {error ?? status}
      </p>
    </li>
  );
}

// `notes`: a line under a row's value, by the row's label (F2-2a fix round 1, EN883 M5: about a month under How often)
function Lines({ lines, notes = {} }: { lines: ScopeLine[]; notes?: Record<string, string | null> }) {
  return (
    <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
      {lines.map((line) => (
        <div key={line.label} className="contents">
          <dt className="text-muted-foreground">{line.label}</dt>
          <dd className="font-medium">
            {line.value}
            {notes[line.label] && <span className="meta block font-normal">{notes[line.label]}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// An offer card's figures on the file view (Task F1-10, C445, C462): each a number over the lender's own words, "as stated" under it.
function OfferLines({ rows }: { rows: OfferRow[] }) {
  return (
    <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
      {rows.map((row) => (
        <div key={row.label} className="contents">
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="flex min-w-0 flex-col [overflow-wrap:anywhere]">
            <span className="font-medium">{row.value}</span>
            {row.asStated && <span className="meta">{row.asStated}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// One authorization: its published text, then every scope key in words (FR27), then its own unticked box. A box whose scope the page
// cannot say in full has no tick. The section's one Confirm records the ticks; a tick never records on its own (WCAG 3.2.2).
function AuthorizationBox({ box, done, failed }: { box: LinkAuthorization; done: boolean; failed: boolean }) {
  const id = `authorization-${box.requestId}`;
  return (
    <article aria-labelledby={`${id}-title`} className="card flex min-w-0 flex-col gap-3 p-4">
      <h3 id={`${id}-title`} className="font-medium">
        {box.title}
      </h3>
      <p id={`${id}-text`} className="whitespace-pre-line text-sm">
        {box.body}
      </p>
      {box.scope && box.scope.details.length > 0 && <Lines lines={box.scope.details} />}
      {box.scope && box.scope.figures.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="text-sm">{LINK_COPY.applicationLead}</p>
          <Lines lines={box.scope.figures} />
        </div>
      )}
      {box.kind === "texts" && <p className="text-sm">{LINK_COPY.notConditional}</p>}
      {!done && !box.scope && <p className="text-sm">{LINK_COPY.cannotAgree}</p>}
      {!done && box.scope && (
        <label className="flex items-center gap-3 text-sm font-medium">
          <input
            id={`${id}-tick`}
            type="checkbox"
            name="accepted"
            value={box.requestId}
            aria-describedby={`${id}-status ${id}-text`}
            aria-invalid={failed ? true : undefined}
            className="size-6 shrink-0"
          />
          <span>
            {LINK_COPY.agree}
            <span className="sr-only">{`: ${box.title}`}</span>
          </span>
        </label>
      )}
      <p id={`${id}-status`} className={failed && !done ? "text-sm text-destructive" : "text-sm font-medium"}>
        {done ? LINK_COPY.agreed : failed ? LINK_COPY.agreeFailed : null}
      </p>
    </article>
  );
}

// The authorizations (Task 36, FR58): every box keeps its own tick, text and recipients; one "Confirm my choices" sends the ticked ones,
// and each is recorded as its own authorization. A box the server could not record says so on itself and keeps its tick; the others are
// recorded all the same, and unticked boxes stay open. The result is announced once, under the button.
function Authorizations({ boxes, agreed, onAgreed, heading = "section-title" }: { boxes: LinkAuthorization[]; agreed: ReadonlySet<number>; onAgreed: (ids: number[]) => void; heading?: string }) {
  const [failed, setFailed] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ text: string; error: boolean } | null>(null);
  const resultRef = useRef<HTMLParagraphElement>(null);
  const open = boxes.filter((box) => box.scope && !agreed.has(box.requestId));
  const tick = (id: number) => document.getElementById(`authorization-${id}-tick`);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const ticked = new FormData(event.currentTarget).getAll("accepted").map(Number);
    if (ticked.length === 0) {
      setResult({ text: LINK_COPY.tickFirst, error: true });
      if (open[0]) tick(open[0].requestId)?.focus();
      return;
    }
    setBusy(true);
    setResult(null);
    const answer = await post("/authorizations", { requestIds: ticked, accepted: true }, LINK_COPY.agreeFailed).catch(() => ({
      ok: false as const,
      message: LINK_COPY.agreeFailed,
    }));
    setBusy(false);
    if (!answer.ok) {
      setResult({ text: answer.message, error: true }); // no answer per box came back: every tick stays for another try
      tick(ticked[0]!)?.focus();
      return;
    }
    const { agreed: saved, failed: refused } = answer.data as { agreed: number[]; failed: number[] };
    setFailed(new Set(refused));
    onAgreed(saved);
    setResult(refused.length === 0 ? { text: LINK_COPY.choicesSaved, error: false } : { text: LINK_COPY.someNotSaved, error: true });
    if (refused[0] !== undefined) tick(refused[0])?.focus();
    else if (open.every((box) => saved.includes(box.requestId))) resultRef.current?.focus(); // the button goes away with the last open box
  }

  return (
    <section aria-labelledby="link-authorizations" className="flex flex-col gap-4">
      <h2 id="link-authorizations" className={heading}>
        {LINK_COPY.authorizations}
      </h2>
      <p className="text-sm">{LINK_COPY.authorizationLead}</p>
      <form method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {boxes.map((box) => (
          <AuthorizationBox key={box.requestId} box={box} done={agreed.has(box.requestId)} failed={failed.has(box.requestId)} />
        ))}
        {open.length > 0 && (
          <div>
            <Button type="submit" disabled={busy} className={ACTION}>
              {LINK_COPY.confirm}
            </Button>
          </div>
        )}
        <p ref={resultRef} tabIndex={-1} role="status" className={result?.error ? "text-sm text-destructive" : "text-sm font-medium"}>
          {result?.text}
        </p>
      </form>
    </section>
  );
}

// One published offer (Task 25): the lender's figures and the choice at once. A disclosure staff attached is there to view, never first, and
// choosing never waits on it (C416, EN661 m-7; EN642: the lender sends its own). The disclosure is unsealed here, from a 60-second URL, and
// shown in the page and in a new tab. "I choose this offer" or "Not for me" records the choice once; acceptance itself happens with the
// lender. Task F1-10: the file view's cheque shows F1-2b's figures, each number over the lender's own words (offerRows, C445, C462). Task
// F1-11 part B (C477): under them, our fee as the client agreed it, or no fee and why (portal.ts feeLine). F2-2a: about a month under the
// figures, and a choice staff recorded after a call said as one (OfferView's monthly and onCall, joined by withOfferTerms).
// `title`: the lender's name, or "Offer {n} from a lender" while the client has not agreed to share with it (QF-6); the buttons' hidden words
// repeat it, so each is told apart from the same button on another card
function OfferItem({ offer, title, onChosen, cheque = false, fee = null }: { offer: OfferView; title: string; onChosen: (choice: "accepted" | "declined") => void; cheque?: boolean; fee?: string | null }) {
  const [disclosure, setDisclosure] = useState<{ url: string; type: string } | null>(null);
  const [choice, setChoice] = useState(offer.choice);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picked = useRef<"accepted" | "declined">("accepted");
  const titleRef = useRef<HTMLHeadingElement>(null);
  const id = `offer-${offer.id}`;
  // the file view's cheque (§13.2): what reaches the bank (the amount paid out, as the lender states it) as the large number, not a line again
  const net = cheque ? offer.figures.find((f) => f.label === LINK_COPY.figureNetDisbursed && f.value !== LINK_COPY.notStated) : undefined;

  async function openDisclosure() {
    setBusy(true);
    setError(null);
    try {
      const answer = await post("/offers", { offerId: offer.id, action: "disclosure" }, LINK_COPY.disclosureFailed);
      if (!answer.ok) return setError(answer.message);
      const { url, key, context } = answer.data as { url: string; key: string; context: string };
      const file = await fetch(url, { cache: "no-store" });
      if (!file.ok) return setError(LINK_COPY.disclosureFailed);
      const plain = await unseal(fromBase64(key), new Uint8Array(await file.arrayBuffer()), fromBase64(context));
      const type = sniffType(plain.subarray(0, 16)) ?? "application/octet-stream";
      setDisclosure({ url: URL.createObjectURL(new Blob([plain as Uint8Array<ArrayBuffer>], { type })), type });
    } catch {
      setError(LINK_COPY.disclosureFailed); // never the network's or the crypto's own text
    } finally {
      setBusy(false);
    }
  }

  async function onChoose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const answer = await post("/offers", { offerId: offer.id, action: "choose", choice: picked.current }, LINK_COPY.choiceFailed).catch(() => ({
      ok: false as const,
      message: LINK_COPY.choiceFailed,
    }));
    setBusy(false);
    if (!answer.ok) return setError(answer.message);
    setChoice(picked.current);
    onChosen(picked.current);
    titleRef.current?.focus(); // the form goes away with the button that had focus
  }

  return (
    <article aria-labelledby={`${id}-title`} className="card flex min-w-0 flex-col gap-3 p-4">
      <h3 ref={titleRef} id={`${id}-title`} tabIndex={-1} className="font-medium">
        {title}
      </h3>
      {/* fix round 1, M8: an expired offer only says so; the link takes no choice on it */}
      {offer.expired && <p className="text-sm">{LINK_COPY.offerExpired}</p>}
      {!offer.expired && net && (
        <p className="flex flex-col">
          <span className="text-sm font-semibold text-success">{LINK_COPY.reachesBank}</span>
          <span className="font-heading text-5xl leading-[3.25rem] font-semibold tracking-[-0.03em] text-success tabular-nums max-md:text-4xl">{net.value.replace(/\.00$/, "")}</span>
        </p>
      )}
      {!offer.expired && (
        <>
          {/* F2-2a: about a month, from the payment and How often, an estimate that says so, under How often (fix round 1, M5) */}
          {cheque ? <OfferLines rows={offerRows(offer)} /> : <Lines lines={offer.figures} notes={{ [LINK_COPY.figurePaymentFrequency]: offer.monthly }} />}
          <p className="meta">{LINK_COPY.computedNote}</p>
          {fee && <p className="border-t pt-3 text-sm">{fee}</p>}
        </>
      )}
      {!offer.expired && choice === null && (
        <form method="post" onSubmit={onChoose} noValidate className="flex flex-col gap-2">
          <p className="text-sm">{LINK_COPY.lenderAcceptance}</p>
          <div className="flex flex-wrap gap-3 max-sm:flex-col">
            <Button type="submit" disabled={busy} onClick={() => (picked.current = "accepted")} className={ACTION}>
              {LINK_COPY.chooseOffer}
              <span className="sr-only">{`: ${title}`}</span>
            </Button>
            <Button type="submit" variant="outline" disabled={busy} onClick={() => (picked.current = "declined")} className={ACTION}>
              {LINK_COPY.declineOffer}
              <span className="sr-only">{`: ${title}`}</span>
            </Button>
          </div>
        </form>
      )}
      {/* QF-6 fix round 1 (EN804): the lender's disclosure names the lender, so it waits for the same consent as the name; the choice never
          waits on it (EN661) */}
      {!offer.expired && offer.hasDisclosure && offer.lender === null && <p className="text-sm">{LINK_COPY.disclosureAfterConsent}</p>}
      {!offer.expired && offer.hasDisclosure && offer.lender !== null && (
        <div className="flex flex-col gap-2">
          {disclosure ? (
            <>
              {disclosure.type === "application/pdf" && <iframe src={disclosure.url} title={LINK_COPY.disclosureFrame} className="h-[70vh] w-full rounded-md border" />}
              {(disclosure.type === "image/jpeg" || disclosure.type === "image/png") && (
                // eslint-disable-next-line @next/next/no-img-element -- a blob of the unsealed file: there is nothing for the image optimizer to fetch
                <img src={disclosure.url} alt={LINK_COPY.disclosureFrame} className="max-w-full rounded-md border" />
              )}
              <a href={disclosure.url} target="_blank" rel="noopener" className="w-fit text-sm font-medium underline underline-offset-4">
                {LINK_COPY.disclosureTab}
              </a>
            </>
          ) : (
            <div>
              <Button type="button" variant="link" disabled={busy} onClick={openDisclosure} className={`px-0 ${ACTION}`}>
                <FileText aria-hidden="true" />
                {LINK_COPY.openDisclosure}
                <span className="sr-only">{`: ${title}`}</span>
              </Button>
            </div>
          )}
        </div>
      )}
      <p role="status" className={error ? "text-sm text-destructive" : "text-sm font-medium"}>
        {/* F2-2a: a choice staff recorded after a call says so ("You chose Harbor's offer on a call on Nov 6.") */}
        {error ?? (choice === "accepted" ? (offer.onCall ?? LINK_COPY.chosen) : choice === "declined" ? LINK_COPY.declinedOffer : "")}
      </p>
    </article>
  );
}

// The link's steps, in this order, only those the link has: agree to the boxes, upload what is needed, choose an offer. Each is done or to
// do from the link's own state and what the client did on this page (Task 36, FR58).
function Steps({ steps }: { steps: { label: string; done: boolean }[] }) {
  if (steps.length === 0) return null;
  return (
    <ol aria-label={LINK_COPY.steps} className="flex flex-wrap gap-2 text-sm">
      {steps.map((step) => (
        <li key={step.label} className={`rounded-full border border-border px-3 py-1 ${step.done ? "bg-secondary text-secondary-foreground" : ""}`}>
          <span className="font-medium">{step.label}</span>: {step.done ? LINK_COPY.stepDone : LINK_COPY.stepToDo}
        </li>
      ))}
    </ol>
  );
}

// Asks the server to draw the page again once the client changed something (fix round 1, EN696 M1). Its own component: the router exists
// only in the app. The file view always has it; the older page only once the client changed something (QF-6 fix round 1, review M3: an
// offer's lender is named on the cards as soon as the client agrees), so the tests that render that page alone need no router.
function Redraw({ changes }: { changes: number }) {
  const router = useRouter();
  useEffect(() => {
    if (changes > 0) router.refresh();
  }, [changes, router]);
  return null;
}

// After Close my file the link's routes answer no more (§13.6), so the page says only that the file is closed, and focus moves there.
export function Closed() {
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => titleRef.current?.focus(), []);
  return (
    <section aria-labelledby="link-closed" className="flex flex-col gap-2">
      <h2 ref={titleRef} id="link-closed" tabIndex={-1} className="section-title">
        {LINK_COPY.closedTitle}
      </h2>
      <p>{LINK_COPY.closedBody}</p>
    </section>
  );
}

// The file view's parts (Task F1-5b): the server-drawn top and What you signed, which section comes first, Still needed's groups and each
// item's extras; `lost`: a closed file, which asks nothing more.
export type FileView = {
  hero: ReactNode;
  signed: ReactNode;
  first: "offers" | "needed";
  lost: boolean;
  groups: { title: string; requestIds: number[] }[];
  extras: Record<number, ItemExtra>;
  statements?: string | null; // Task F1-8 (C470): the closing line's statements part (portal.ts statementsLine)
};

/**
 * `empty`: the link asks nothing (portal.ts nothingAsked); `footer`: the broker footer line; `canClose`: an open funding deal to close;
 * `privacyUrl`: the broker's privacy policy; `preferences`: what is on record, or false on a link that is not a funding one (C431);
 * `file`: the file view, when the link has a funding file to show; `held`: the boxes held from step 1, which the preferences show (F1-4, C419);
 * `fees`: each offer's fee line by offer id (C477); `agreement` (F2-B): the fee agreement to sign here, on a link that asks no application to
 * sign: its Sign stop takes the agreement's place among the permissions (it is initialled and signed, never ticked).
 */
export function LinkPage({
  documents,
  authorizations,
  offers,
  empty = false,
  footer = null,
  canClose = false,
  privacyUrl = null,
  preferences = { emailMarketing: null, texts: null },
  file = null,
  held = [],
  fees = {},
  agreement = null,
}: Pick<LinkView, "documents" | "authorizations" | "offers"> & {
  empty?: boolean;
  footer?: string | null;
  canClose?: boolean;
  privacyUrl?: string | null;
  preferences?: OnRecordChoices | false;
  file?: FileView | null;
  held?: HeldGroup[];
  fees?: Record<number, string>;
  agreement?: { requestId: number; clauses: string[]; disclosure: string[]; today: string; shown: string; identity?: ReactNode } | null; // identity: ES-2a fix 1
}) {
  const [agreed, setAgreed] = useState<ReadonlySet<number>>(() => new Set(authorizations.filter((box) => box.done).map((box) => box.requestId)));
  const [uploaded, setUploaded] = useState<ReadonlySet<number>>(() => new Set());
  const [choices, setChoices] = useState<ReadonlyMap<number, OfferView["choice"]>>(() => new Map(offers.map((offer) => [offer.id, offer.choice])));
  const [closed, setClosed] = useState(false);
  // F2-B: the fee agreement is never a tick box; its own Sign stop asks it (agreement), and What you signed shows it once signed
  const ticks = authorizations.filter((box) => !box.agreement);
  const [asked] = useState(() => ticks.filter((box) => !box.done)); // the file view asks only these; the rest are in What you signed
  // the file view's sentence and route are drawn on the server: after an upload, an agreement or a choice, it draws them again, so they
  // agree with the closing line (fix round 1, EN696 M1); what the client did here (each item's state, the boxes asked, the choices) stays
  const [changes, setChanges] = useState(0);
  const redraw = () => setChanges((n) => n + 1);
  // fix round 1, M3: Agree counts only the boxes the client can agree to here (a box the page cannot say in full is not one); the offer step
  // is done once an offer is chosen, or once none is left open (each declined or expired)
  const choiceOf = (offer: OfferView) => choices.get(offer.id) ?? null;
  const received = (item: LinkDocument) => item.status === "received" || item.status === "accepted" || uploaded.has(item.requestId);
  const closing = receivedLine(documents.filter(received).length, documents.length);
  const steps = [
    ...(ticks.length > 0 ? [{ label: LINK_COPY.stepAgree, done: ticks.every((box) => !box.scope || agreed.has(box.requestId)) }] : []),
    ...(agreement ? [{ label: LINK_COPY.agreementStep, done: false }] : []),
    ...(documents.length > 0 ? [{ label: LINK_COPY.stepUpload, done: documents.every(received) }] : []),
    ...(offers.length > 0
      ? [{ label: LINK_COPY.stepOffer, done: offers.some((offer) => choiceOf(offer) === "accepted") || offers.every((offer) => offer.expired || choiceOf(offer) !== null) }]
      : []),
  ];
  const onUploaded = (id: number) => () => {
    setUploaded((was) => new Set([...was, id]));
    redraw();
  };
  const onAgreed = (ids: number[]) => {
    setAgreed((was) => new Set([...was, ...ids]));
    if (ids.length > 0) redraw();
  };
  const offersSection = offers.length > 0 && (
    <section aria-labelledby="link-offers" className={file ? "grid grid-cols-1 gap-6 lg:grid-cols-2" : "flex flex-col gap-4"}>
      <h2 id="link-offers" className={file ? `${FILE_H2} lg:col-span-2` : "section-title"}>
        {LINK_COPY.offers}
      </h2>
      {offers.map((offer, i) => (
        <OfferItem
          key={offer.id}
          offer={offer}
          title={offer.lender ?? LINK_COPY.anyLender.replace("{n}", String(i + 1))}
          cheque={file !== null}
          fee={fees[offer.id]}
          onChosen={(choice) => {
            setChoices((was) => new Map([...was, [offer.id, choice]]));
            redraw();
          }}
        />
      ))}
    </section>
  );
  // the file view's Still needed: the permissions still to agree to, then the items, titled by who asked (§13.2)
  const byId = new Map(documents.map((item) => [item.requestId, item]));
  const agreementSection = (heading: string) =>
    agreement && <FeeAgreementSign requestId={agreement.requestId} clauses={agreement.clauses} disclosure={agreement.disclosure} today={agreement.today} shown={agreement.shown} headingClass={heading} identity={agreement.identity} />;
  const neededSection = file && (
    <>
      {agreementSection(FILE_H2)}
      {asked.length > 0 && <Authorizations boxes={asked} agreed={agreed} onAgreed={onAgreed} heading={FILE_H2} />}
      {file.groups.map((group, g) => (
        <section key={group.title} aria-labelledby={`file-needed-${g}`} className="flex flex-col gap-5">
          <h2 id={`file-needed-${g}`} className={FILE_H2}>
            {group.title}
          </h2>
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {group.requestIds.flatMap((id) => {
              const item = byId.get(id);
              return item ? [<DocumentItem key={id} item={item} extra={file.extras[id]} onUploaded={onUploaded(id)} />] : [];
            })}
          </ul>
        </section>
      ))}
    </>
  );
  return (
    <div className={file ? "flex flex-col gap-14 max-md:gap-10" : "mt-6 flex flex-col gap-10"}>
      {closed ? (
        <Closed />
      ) : empty ? (
        <p className="text-lg">{LINK_COPY.nothingAsked}</p>
      ) : file ? (
        <>
          <Redraw changes={changes} />
          {file.hero}
          {!file.lost &&
            (file.first === "offers" ? (["offers", "needed"] as const) : (["needed", "offers"] as const)).map((part) => (
              <Fragment key={part}>{part === "offers" ? offersSection : neededSection}</Fragment>
            ))}
          {file.signed}
          {(file.statements || closing) && <p className="meta">{[file.statements, closing].filter(Boolean).join(" ")}</p>}
        </>
      ) : (
        <>
          {changes > 0 && <Redraw changes={changes} />}
          <Steps steps={steps} />
          {agreementSection("section-title")}
          {ticks.length > 0 && <Authorizations boxes={ticks} agreed={agreed} onAgreed={onAgreed} />}
          {documents.length > 0 && (
            <section aria-labelledby="link-needed" className="flex flex-col gap-4">
              <h2 id="link-needed" className="section-title">
                {LINK_COPY.needed}
              </h2>
              <ul className="flex flex-col gap-3">
                {documents.map((item) => (
                  <DocumentItem key={item.requestId} item={item} onUploaded={onUploaded(item.requestId)} />
                ))}
              </ul>
            </section>
          )}
          {offersSection}
          {closing && <p className="meta">{closing}</p>}
        </>
      )}
      <PortalFooter line={footer} privacyUrl={privacyUrl} preferences={preferences} held={held} canClose={canClose} closed={closed} onClosed={() => setClosed(true)} />
    </div>
  );
}
