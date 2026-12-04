import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PORTAL_BUTTON, SignInFrame } from "@/components/partners/portal-frame";
import { partnerPath } from "@/lib/partners/auth";
import { programByCode, signInPath } from "@/lib/partners/portal";
import { isLinkToken } from "@/lib/proposals/token";
import { getBrand } from "@/lib/brand";

export const metadata: Metadata = { title: { absolute: "Partner sign-in" }, robots: { index: false, follow: false } };

// The emailed link (Task 94a; spec §4): it only shows a button, so a mail scanner that opens the link does not use it up. Reading this page
// checks and records nothing; the button's post does.
export default async function PartnerLink({ params }: PageProps<"/partners/[code]/sign-in/[token]">) {
  const { code, token } = await params;
  const program = (await programByCode(code)) ?? notFound();
  if (!isLinkToken(token)) redirect(signInPath(code, "?error=expired"));
  return (
    <SignInFrame brand={await getBrand()} program={program.name}>
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl leading-8 font-medium">{`Sign in to ${program.name}`}</h1>
        <p className="meta">Press the button to sign in on this device.</p>
      </div>
      <form method="post" action={partnerPath(code, `/sign-in/${token}/confirm`)}>
        <button type="submit" className={PORTAL_BUTTON}>
          Sign in
        </button>
      </form>
    </SignInFrame>
  );
}
