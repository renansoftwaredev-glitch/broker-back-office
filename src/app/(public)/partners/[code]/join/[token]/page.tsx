import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PORTAL_BUTTON, SignInFrame } from "@/components/partners/portal-frame";
import { getBrand } from "@/lib/brand";
import { partnerPath } from "@/lib/partners/auth";
import { programByCode } from "@/lib/partners/portal";
import { signupOpen } from "@/lib/partners/signup-server";
import { isLinkToken } from "@/lib/proposals/token";

export const metadata: Metadata = { title: "Become a partner", robots: { index: false, follow: false } };

// Broker P1 Task 2: the emailed link only shows a button, so a mail scanner that opens it does not use it up. The button's post confirms.
export default async function JoinLink({ params }: PageProps<"/partners/[code]/join/[token]">) {
  const { code, token } = await params;
  const program = (await programByCode(code)) ?? notFound();
  if (!(await signupOpen(code))) notFound();
  if (!isLinkToken(token)) redirect(partnerPath(code, "/join?error=expired"));
  return (
    <SignInFrame brand={await getBrand()} program={program.name}>
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl leading-8 font-medium">{`Become a partner of ${program.name}`}</h1>
        <p className="meta">Press the button to confirm your email.</p>
      </div>
      <form method="post" action={partnerPath(code, `/join/${token}/confirm`)}>
        <button type="submit" className={PORTAL_BUTTON}>
          Confirm my email
        </button>
      </form>
    </SignInFrame>
  );
}
