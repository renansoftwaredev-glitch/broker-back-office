import { buttonVariants } from "@/components/ui/button";
import { demoCodeWords, type LinkIdentityState, maskEmail } from "@/lib/signing/identity";
import { SIGNER_ERRORS } from "@/lib/signing/link";

// What the code step says after a post, by the code= or code_error= the code route sends back (anything else: nothing).
const PORTAL_WORDS: Record<string, string> = {
  ...SIGNER_ERRORS,
  LOCKED: "Too many wrong codes, so signing is locked on this link. Ask your funding specialist for a new link.",
  CODE_MANY: "We emailed the most codes this link allows. Ask your funding specialist for a new link.",
  CODE_NOT_SENT: "We could not email you a code just now. Try again later, or call your funding specialist.",
};
export const codeNotice = (error: unknown, done: unknown) => ({
  error: typeof error === "string" && Object.hasOwn(PORTAL_WORDS, error) ? (PORTAL_WORDS[error] ?? null) : null,
  sent: done === "sent",
});

const BUTTON = buttonVariants({ size: "lg" }) + " min-h-11 self-start px-5 text-base";
const OUTLINE = buttonVariants({ variant: "outline", size: "lg" }) + " min-h-11 self-start px-5 text-base";
const INPUT = "min-h-11 w-40 rounded-md border border-current bg-transparent px-3 text-base tracking-widest";

/**
 * ES-2a fix round 1 (item 1): the portal's emailed code before the Sign button (drawn on the server, so it works without JavaScript): plain
 * forms posting to /d/<token>/code, each input labelled, the outcome in a status region. The page's GET never sends a code; the client asks
 * for one. Once this browser passed, one line says so and the Sign button works. `base` is /d/<token>/code (the action of every form).
 */
// demo: a typed demo client's live code, shown here because no email goes out (fix round 2, I1); null for every real client
export function PortalCodeStep({ base, state, notice, level = 2, demo = null }: { base: string; state: LinkIdentityState; notice: { error: string | null; sent: boolean }; level?: 2 | 3; demo?: string | null }) {
  const Heading = level === 2 ? "h2" : "h3";
  const to = maskEmail(state.email);
  const note = notice.error ?? (notice.sent ? "We emailed you a code. It works for 10 minutes." : null);
  const tries = `${state.triesLeft} ${state.triesLeft === 1 ? "try" : "tries"} left before signing locks on this link.`;
  return (
    <section
      aria-labelledby="portal-code-title"
      className="flex w-full max-w-3xl min-w-0 flex-col gap-3 rounded-sm border-l-4 border-current bg-white p-6 text-[oklch(0.205_0.032_262)] max-md:p-5"
    >
      <Heading id="portal-code-title" className="text-base font-semibold">
        Confirm it is you
      </Heading>
      <div role="status" aria-live="polite" className={notice.error ? "text-sm font-medium text-destructive" : note ? "text-sm font-medium" : "sr-only"}>
        {state.passed ? "" : (note ?? "")}
      </div>
      {state.passed ? (
        <p className="text-sm">
          {state.passedDemo ? "Done: you typed the code shown here. It was a demo code, so no email went out. You can sign now." : `Done: you typed the code we emailed to ${to}. You can sign now.`}
        </p>
      ) : state.locked ? (
        <p className="text-sm">Too many wrong codes, so signing is locked on this link. Ask your funding specialist for a new link.</p>
      ) : state.codeLive ? (
        <>
          {demo && <p className="text-sm font-medium">{demoCodeWords(demo)}</p>}
          <form method="post" action={base} className="flex flex-col gap-3">
            <input type="hidden" name="action" value="check" />
            <div className="flex flex-col gap-1">
              <label htmlFor="portal-code" className="text-sm font-medium">
                {demo ? "The 6-digit code shown above" : `The 6-digit code we emailed to ${to}`}
              </label>
              <input id="portal-code" name="code" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" aria-describedby="portal-code-tries" className={INPUT} />
              <p id="portal-code-tries" className="text-xs">
                {tries}
              </p>
            </div>
            <button type="submit" className={BUTTON}>
              Confirm the code
            </button>
          </form>
          <form method="post" action={base} className="flex flex-col gap-2">
            <input type="hidden" name="action" value="send" />
            <p className="text-sm">No email? Check your spam folder, or ask for a new code. Only the newest code works.</p>
            <button type="submit" className={OUTLINE}>
              Email me a new code
            </button>
          </form>
        </>
      ) : (
        <form method="post" action={base} className="flex flex-col gap-3">
          <input type="hidden" name="action" value="send" />
          <p className="text-sm">{`Before you sign, confirm it is you. We will email a 6-digit code to ${to}.`}</p>
          <button type="submit" className={BUTTON}>
            Email me a code
          </button>
        </form>
      )}
    </section>
  );
}
