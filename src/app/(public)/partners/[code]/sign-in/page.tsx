import { Mail } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PORTAL_BUTTON, SignInFrame } from "@/components/partners/portal-frame";
import { control, TextField } from "@/components/text-field";
import { partnerPath, SIGN_IN_ERRORS } from "@/lib/partners/auth";
import { programByCode, readSession, signInPath } from "@/lib/partners/portal";
import { getBrand } from "@/lib/brand";

export const metadata: Metadata = { title: { absolute: "Partner sign-in" }, robots: { index: false, follow: false } };

// Partner sign-in (Task 94a; spec §5): one email field, no password. After the post the page says "Check your email" whatever the address
// was (the address is never put in the page's address). Messages come from a fixed list; nothing from the address bar is echoed.
export default async function PartnerSignIn({ params, searchParams }: PageProps<"/partners/[code]/sign-in">) {
  const { code } = await params;
  const query = await searchParams;
  const program = (await programByCode(code)) ?? notFound();
  if (await readSession(code)) redirect(partnerPath(code));

  if (query.sent === "1") {
    return (
      <SignInFrame brand={await getBrand()} program={program.name}>
        <h1 className="font-heading text-2xl leading-8 font-medium">Check your email</h1>
        <p role="status">If this email belongs to a partner, a sign-in link is on its way. It works once, for 15 minutes.</p>
        <Link href={signInPath(code)} className="text-sm font-medium underline underline-offset-4">
          Use a different email
        </Link>
      </SignInFrame>
    );
  }

  const error = typeof query.error === "string" && Object.hasOwn(SIGN_IN_ERRORS, query.error) ? SIGN_IN_ERRORS[query.error]! : null;
  return (
    <SignInFrame brand={await getBrand()} program={program.name}>
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl leading-8 font-medium">Partner sign-in</h1>
        <p className="meta">{`${program.name} partner portal`}</p>
      </div>
      {query.out === "1" && !error && <p role="status">You are signed out.</p>}
      <form method="post" action={partnerPath(code, "/sign-in/send")} className="flex flex-col gap-4">
        <TextField label="Email" id="email" type="email" autoComplete="email" required maxLength={254} className={`h-11 ${control} text-base`} error={error} />
        <button type="submit" className={PORTAL_BUTTON}>
          <Mail aria-hidden="true" />
          Email me a sign-in link
        </button>
        <p className="meta">No password needed. We&apos;ll email you a link that works for 15 minutes.</p>
      </form>
    </SignInFrame>
  );
}
