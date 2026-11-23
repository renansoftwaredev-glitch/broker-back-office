import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { DocumentFrame, SignaturePad, ViewNotice } from "@/components/signature-pad";
import { FitCheck } from "@/components/signing-fit";
import { type FilledField, FilledFields, InitialsPreview, type SignerField, SignerFields } from "@/components/signing-fields-form";
import { SigningLayer } from "@/components/signing-layer";
import { fieldName, fieldsForSigner, shownToOthers, valueWords } from "@/lib/signing/fields";
import { buttonVariants } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { CONSENT_LINE, disclosureText } from "@/lib/signing/disclosure";
import { handOffAllowed, MAX_HANDOFFS, resolveSigningLink, SIGNER_ERRORS, type SigningLink, signingLinkPath } from "@/lib/signing/link";
import { resolveCopyLink } from "@/lib/signing/copies";
import { DEMO_COOKIE, demoCode, demoCodeWords, IDENTITY_COOKIE, identityOpen, identityState, type IdentityState, maskEmail } from "@/lib/signing/identity";
import { isLinkToken } from "@/lib/proposals/token";
import { businessEmail } from "@/lib/signing/mail";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";

// The signer link (Task 84a): no account, no login. The token is checked first; a dead or malformed one is the same 404. Reading the page
// records nothing (a link scanner GETs it): the page's script posts the view, and the one sign post records it when there is no script
// (I2). Typed signing works without JavaScript: tick, type, "Sign and agree". Below 768 px the page leads with "Open the document" (I14).
// Task 85a: "Decline to sign" beside "Ask for paper instead"; a signer who signed while others still have to sees how far it got. Task 87:
// "Someone else should sign this" hands the place to another person (a form that works without JavaScript).
// Task ES-2a (item 10): a token that is no signer's may be a copy-only recipient's, which only ever shows the signed copy.
// Task ES-2a (item 8): a signer with an identity check sees only the code step (no document, no fields) until this browser passed it; the
// GET never sends a code (the signer asks for one with a post).
// Task ES-2b (item 1): the sign form carries the signing layer (SigningLayer), a script on top of the form: the pages with the signer's
// fields at every width (only when there are fields: a page without keeps leading with Open the document on a phone), what is left and
// Next, a press for each signature box, the Finish dialog, the warning before leaving and the button off while sending. Without
// JavaScript, the form below signs as before.
const resolve = cache((token: string) => resolveSigningLink(createAdminSupabase(), token));
const resolveCopy = cache((token: string) => resolveCopyLink(createAdminSupabase(), token));

export async function generateMetadata({ params }: PageProps<"/s/[token]">): Promise<Metadata> {
  const { token } = await params;
  const link = (await resolve(token)) ?? (await resolveCopy(token));
  return { title: { absolute: link ? `${link.title}, from ${link.business}` : "Document to sign" }, robots: { index: false, follow: false } };
}

const BUTTON = buttonVariants({ size: "lg" }) + " min-h-11 px-5 text-base";
const OUTLINE = buttonVariants({ variant: "outline", size: "lg" }) + " min-h-11 px-5 text-base";

export default async function SigningPage({ params, searchParams }: PageProps<"/s/[token]">) {
  const { token } = await params;
  const query = await searchParams;
  const found = await resolve(token);
  const base = signingLinkPath(token);
  const document = `${base}/document`;
  if (!found) {
    const copy = (await resolveCopy(token)) ?? notFound();
    return (
      <main className="mx-auto flex w-full max-w-[72ch] flex-col gap-4 px-4 py-10 [overflow-wrap:anywhere] sm:px-6">
        <p className="meta">{`From ${copy.business}`}</p>
        <h1 className="page-title">{copy.title}</h1>
        <p role="status" className="font-medium">
          {`${copy.business} sent you a copy of this signed document. You do not need to sign anything.`}
        </p>
        <p>{`Everyone signed it by ${formatDateTime(copy.signedAt, copy.timeZone)}.`}</p>
        <a href={document} download="signed-document.pdf" className={BUTTON + " self-start"}>
          Download signed copy
        </a>
        <p className="meta">{"This link works for 90 days from when we sent it. The email we sent you has the same link."}</p>
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium">The signed file&apos;s SHA-256 fingerprint</p>
          <p className="font-mono text-sm break-all">{copy.signedSha256}</p>
          <p className="meta">
            Any change to the file would change this fingerprint. To check a copy later, drop it on the{" "}
            <a href="/verify" className="underline underline-offset-4 hover:no-underline">
              Verify page
            </a>
            .
          </p>
        </div>
      </main>
    );
  }
  const link = found;
  const error = typeof query.error === "string" && Object.hasOwn(SIGNER_ERRORS, query.error) ? SIGNER_ERRORS[query.error] : null;
  if (!link.inPerson) {
    const jar = await cookies();
    const session = jar.get(IDENTITY_COOKIE)?.value;
    const identity = await identityState(scopedDb(createAdminSupabase(), link.clientId), link, isLinkToken(session) ? session : null);
    if (!identityOpen(identity, link)) {
      const demo = demoCode(identity, jar.get(DEMO_COOKIE)?.value); // fix round 2 (I1): a typed demo client's code, shown, never emailed
      return <CodeStep link={link} identity={identity} base={base} error={error ?? null} sent={query.done === "code_sent"} demo={demo} />;
    }
  }

  if (link.mode === "between") {
    // Task 85a: this signer signed; the others have not all signed yet
    return (
      <main className="mx-auto flex w-full max-w-[72ch] flex-col gap-4 px-4 py-10 [overflow-wrap:anywhere] sm:px-6">
        <p className="meta">{`From ${link.business}`}</p>
        <h1 className="page-title">{link.title}</h1>
        <p role="status" className="font-medium">
          {`Signed ${link.signedCount} of ${link.signerCount}. You will get the signed copy by email when everyone has signed.`}
        </p>
        <a href={document} target="_blank" rel="noopener" className={OUTLINE + " self-start"}>
          Open the document
        </a>
        <p className="meta">This is the document as it was sent, without the signatures.</p>
      </main>
    );
  }

  if (link.mode === "copy") {
    return (
      <main className="mx-auto flex w-full max-w-[72ch] flex-col gap-4 px-4 py-10 [overflow-wrap:anywhere] sm:px-6">
        <p className="meta">{`From ${link.business}`}</p>
        <h1 className="page-title">{link.title}</h1>
        <p role="status" className="font-medium">
          {query.done === "signed" ? "Thank you. You signed this document." : "You signed this document."}
        </p>
        <p>{`Signed ${formatDateTime(link.signerSignedAt ?? link.signedAt!, link.timeZone)} by ${link.signedName ?? ""}.`}</p>
        <a href={document} download="signed-document.pdf" className={BUTTON + " self-start"}>
          Download signed copy
        </a>
        <p className="meta">{"This link keeps working for 90 days after signing. The email we sent you has the same link."}</p>
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium">The signed file&apos;s SHA-256 fingerprint</p>
          <p className="font-mono text-sm break-all">{link.signedSha256}</p>
          <p className="meta">
            Any change to the file would change this fingerprint. To check a copy later, drop it on the{" "}
            <a href="/verify" className="underline underline-offset-4 hover:no-underline">
              Verify page
            </a>
            .
          </p>
        </div>
        <p className="text-sm">{`Would you like it on paper? Reply to the email from ${link.business}, and they will send you a paper copy free of charge.`}</p>
      </main>
    );
  }

  const db = scopedDb(createAdminSupabase(), link.clientId);
  const { replyTo } = await businessEmail(db);
  const lines = disclosureText({ name: link.business, replyTo });
  // Task 85b: this signer's own fields, in reading order; fix round 1 (I1): every field already filled, by whom, with its value
  const [{ data: fieldRows, error: fieldsError }, { data: signerRows, error: signersError }, handOff] = await Promise.all([
    db.select("signing_fields", "id, kind, page, x, y, w, h, required, label, prefill, options, value, signer_position").eq("request_id", link.requestId),
    db.select("signing_signers", "position, role, status").eq("request_id", link.requestId),
    handOffAllowed(db, link), // Task 87
  ]);
  if (fieldsError || signersError) throw new Error("Could not read the fields");
  const all = ((fieldRows ?? []) as (Omit<SignerField, "x" | "y" | "w" | "h"> & { x: number | string; y: number | string; w: number | string; h: number | string; signer_position: number })[]).map(
    (f) => ({ ...f, x: Number(f.x), y: Number(f.y), w: Number(f.w), h: Number(f.h) }),
  );
  const fields = fieldsForSigner(all, link.position);
  const others = (signerRows ?? []) as { position: number; role: string | null; status: string }[];
  const roles = new Map(others.map((s) => [s.position, s.role ?? "Signer"]));
  // ES-2b fix round 1 (M2): values from the record, and the entries of signers who signed (a group mate's only once they signed)
  const signed = new Set(others.filter((s) => s.status === "signed").map((s) => s.position));
  const filled: FilledField[] = [...new Set(all.map((f) => f.signer_position))]
    .sort((a, b) => a - b)
    .flatMap((position) => fieldsForSigner(all, position))
    .filter((f) => shownToOthers(f, link.position, signed))
    .sort((a, b) => Number(a.prefill === null) - Number(b.prefill === null))
    .map((f) => {
      const value = valueWords(f.kind, f.value!);
      const by = f.prefill ? "Filled in from the record" : `Filled by signer ${f.signer_position} (${roles.get(f.signer_position) ?? "Signer"})`;
      return { id: f.id, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, value, words: `${by}: ${fieldName(f)}: ${value}` };
    });
  const hasInitials = fields.some((f) => f.kind === "initials");
  // Task 87: a refused hand-off reopens its form, with the reason at the top of the page
  const handError = typeof query.error === "string" && ["HAND", "SG011", "SG014", "SG015", "SG016"].includes(query.error);
  const frameTitle = `${link.title} (PDF, ${link.pageCount} ${link.pageCount === 1 ? "page" : "pages"})`;
  return (
    <main className="mx-auto flex w-full max-w-[90ch] flex-col gap-6 px-4 py-10 [overflow-wrap:anywhere] sm:px-6">
      <ViewNotice />
      <div className="flex flex-col gap-1">
        <p className="meta">
          {link.inPerson ? `You are signing in person on ${link.business}'s device.` : `${link.business} sent you this document to sign.`}
        </p>
        <h1 className="page-title">{link.title}</h1>
      </div>
      <div role="status" aria-live="polite" className={error ? "font-medium text-destructive" : "sr-only"}>
        {error ?? ""}
      </div>

      <section aria-labelledby="signing-document" className="flex flex-col gap-3">
        <h2 id="signing-document" className="section-title">
          The document
        </h2>
        <a href={document} target="_blank" rel="noopener" className={OUTLINE + " self-start md:hidden"}>
          Open the document
        </a>
        <DocumentFrame title={frameTitle} src={document} />
        <noscript>
          <iframe title={frameTitle} src={document} className="hidden h-[70vh] w-full rounded-md border border-border md:block" />
        </noscript>
        <p className="hidden text-sm md:block">
          <a href={document} target="_blank" rel="noopener" className="underline underline-offset-4 hover:no-underline">
            Open the document
          </a>{" "}
          in a new tab to read or save it.
        </p>
      </section>

      <section aria-labelledby="signing-disclosure" className="flex flex-col gap-3">
        <h2 id="signing-disclosure" className="section-title">
          Before you sign
        </h2>
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
      </section>

      {filled.length > 0 && (
        <section aria-labelledby="signing-filled" className="flex flex-col gap-3">
          <h2 id="signing-filled" className="section-title">
            Already filled in
          </h2>
          <FilledFields filled={filled} />
        </section>
      )}

      <form method="post" action={`${base}/sign`} className="card flex flex-col gap-4 p-4">
        <input type="hidden" name="method" value="typed" />
        <SigningLayer src={fields.length + filled.length > 0 ? `${document}?in=page` : null} fields={fields} filled={filled} />
        {fields.length > 0 && <SignerFields fields={fields} />}
        <label className="flex items-start gap-3 text-sm font-medium">
          <input type="checkbox" name="consent" required className="mt-0.5 size-6 shrink-0" />
          <span>{CONSENT_LINE}</span>
        </label>
        <div className="flex flex-col gap-1">
          <label htmlFor="signer-name" className="text-sm font-medium">
            Type your name
          </label>
          <input id="signer-name" name="name" required maxLength={200} autoComplete="name" className="min-h-11 rounded-md border border-border bg-card px-3 text-base" />
          <p className="meta">Your typed name is your signature.</p>
          {hasInitials && <InitialsPreview />}
        </div>
        <SignaturePad />
        <FitCheck />
        <button type="submit" className={BUTTON + " self-start"}>
          Sign and agree
        </button>
      </form>

      <div className="flex flex-col gap-6 border-t pt-6 md:flex-row md:items-start">
        <form method="post" action={`${base}/paper`} className="flex flex-1 flex-col gap-2">
          <p className="text-sm">{`Rather have it on paper? ${link.business} will send it to you. This link then stops working.`}</p>
          <button type="submit" className={OUTLINE + " self-start"}>
            Ask for paper instead
          </button>
        </form>
        {handOff === "ok" ? (
          <details className="flex flex-1 flex-col gap-2" open={handError}>
            <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium underline underline-offset-4">Someone else should sign this</summary>
            <form method="post" action={`${base}/hand-off`} className="mt-2 flex flex-col gap-3 rounded-md border bg-surface-2 p-4">
              <p className="text-sm">{`Hand it to the right person, for example the owner or a manager. We email them their own link, and your link stops working.`}</p>
              <div className="flex flex-col gap-1">
                <label htmlFor="hand-name" className="text-sm font-medium">
                  Their full name
                </label>
                <input id="hand-name" name="name" required maxLength={200} autoComplete="off" className="min-h-11 rounded-md border border-border bg-card px-3 text-base" />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="hand-email" className="text-sm font-medium">
                  Their email
                </label>
                <input id="hand-email" name="email" type="email" required maxLength={320} autoComplete="off" className="min-h-11 rounded-md border border-border bg-card px-3 text-base" />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="hand-reason" className="text-sm font-medium">
                  Why you are handing it on
                </label>
                <textarea id="hand-reason" name="reason" required maxLength={500} rows={3} aria-describedby="hand-reason-hint" className="rounded-md border border-border bg-card px-3 py-2 text-base" />
                <p id="hand-reason-hint" className="meta">{`${link.business} sees this, and it is printed on the signing record.`}</p>
              </div>
              <button type="submit" className={BUTTON + " self-start"}>
                Hand it to them
              </button>
            </form>
          </details>
        ) : handOff === "partner" ? (
          <p className="flex-1 text-sm">This is your own partner document, so it cannot be handed to someone else.</p>
        ) : handOff === "used" ? (
          <p className="flex-1 text-sm">{`This was handed on ${MAX_HANDOFFS} times. Ask ${link.business} if someone else should sign.`}</p>
        ) : null}
        <details className="flex flex-1 flex-col gap-2">
          <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium underline underline-offset-4">I do not want to sign</summary>
          <form method="post" action={`${base}/decline`} className="mt-2 flex flex-col gap-2">
            <p className="text-sm">{`Declining stops this document for everyone who signs it. ${link.business} will be told.`}</p>
            <label htmlFor="decline-reason" className="text-sm font-medium">
              Why (optional)
            </label>
            <textarea id="decline-reason" name="reason" maxLength={500} rows={3} className="rounded-md border border-border bg-card px-3 py-2 text-base" />
            <button type="submit" className={OUTLINE + " self-start"}>
              Decline to sign
            </button>
          </form>
        </details>
      </div>
    </main>
  );
}

// The code step (Task ES-2a, item 8): plain forms that work without JavaScript, each input labelled, the outcome in a status region.
function CodeStep({ link, identity, base, error, sent, demo }: { link: SigningLink; identity: IdentityState; base: string; error: string | null; sent: boolean; demo: string | null }) {
  const note = error ?? (sent ? "We emailed you a code. It works for 10 minutes." : null);
  const tries = `${identity.triesLeft} ${identity.triesLeft === 1 ? "try" : "tries"} left before this link locks.`;
  const input = "min-h-11 rounded-md border border-border bg-card px-3 text-base";
  return (
    <main className="mx-auto flex w-full max-w-[72ch] flex-col gap-4 px-4 py-10 [overflow-wrap:anywhere] sm:px-6">
      <p className="meta">{`From ${link.business}`}</p>
      <h1 className="page-title">{link.title}</h1>
      <div role="status" aria-live="polite" className={error ? "font-medium text-destructive" : note ? "font-medium" : "sr-only"}>
        {note ?? ""}
      </div>
      <h2 className="section-title">Confirm it is you</h2>
      {identity.locked ? (
        <p>{`This link is locked after 5 wrong codes. Ask ${link.business} to send you a new link.`}</p>
      ) : identity.check === "access_code" ? (
        <form method="post" action={`${base}/code`} className="card flex flex-col gap-4 p-4">
          <p className="text-sm">{`${link.business} gave you an access code for this document. It is not in the email. Type it to open the document.`}</p>
          <input type="hidden" name="action" value="check" />
          <div className="flex flex-col gap-1">
            <label htmlFor="identity-code" className="text-sm font-medium">
              Access code
            </label>
            <input id="identity-code" name="code" required maxLength={40} autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-describedby="identity-tries" className={input} />
            <p id="identity-tries" className="meta">{tries}</p>
          </div>
          <button type="submit" className={BUTTON + " self-start"}>
            Open the document
          </button>
        </form>
      ) : identity.codeLive ? (
        <>
          {demo && <p className="font-medium">{demoCodeWords(demo)}</p>}
          <form method="post" action={`${base}/code`} className="card flex flex-col gap-4 p-4">
            <input type="hidden" name="action" value="check" />
            <div className="flex flex-col gap-1">
              <label htmlFor="identity-code" className="text-sm font-medium">
                {demo ? "The 6-digit code shown above" : `The 6-digit code we emailed to ${maskEmail(link.email)}`}
              </label>
              <input id="identity-code" name="code" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" aria-describedby="identity-tries" className={input} />
              <p id="identity-tries" className="meta">{tries}</p>
            </div>
            <button type="submit" className={BUTTON + " self-start"}>
              Open the document
            </button>
          </form>
          <form method="post" action={`${base}/code`} className="flex flex-col gap-2">
            <input type="hidden" name="action" value="send" />
            <p className="text-sm">No email? Check your spam folder, or ask for a new code. Only the newest code works.</p>
            <button type="submit" className={OUTLINE + " self-start"}>
              Email me a new code
            </button>
          </form>
        </>
      ) : (
        <form method="post" action={`${base}/code`} className="card flex flex-col gap-4 p-4">
          <input type="hidden" name="action" value="send" />
          <p className="text-sm">{`To open this document, confirm it is you. We will email a 6-digit code to ${maskEmail(link.email)}.`}</p>
          <button type="submit" className={BUTTON + " self-start"}>
            Email me a code
          </button>
        </form>
      )}
    </main>
  );
}
