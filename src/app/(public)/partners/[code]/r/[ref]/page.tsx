import { CircleCheck, CircleOff } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PublicFrame } from "@/components/partners/portal-frame";
import { ReferralForm } from "@/components/partners/referral-form";
import { programByCode } from "@/lib/partners/portal";
import { referFromLink } from "@/lib/partners/referral-actions";
import { consentTicks, PURPOSES } from "@/lib/partners/referral-form";
import { referralLink } from "@/lib/partners/referrals";
import { getBrand } from "@/lib/brand";

export const metadata: Metadata = { title: { absolute: "Business funding" }, robots: { index: false, follow: false } };

// A partner's public referral link (Task 94b; spec §9.2, §9.7; mockup mock-referral-link): the business owner sends their own details; their
// consent (email and phone, never texts) is recorded only when they press the button in the confirmation email (double opt-in, EN210). No sign-in. A paused partner's link says it is not active. Nothing here mentions
// rates, approval odds or AI.
export default async function ReferralLinkPage({ params, searchParams }: PageProps<"/partners/[code]/r/[ref]">) {
  const { code, ref } = await params;
  const query = await searchParams;
  const program = (await programByCode(code)) ?? notFound();
  const link = await referralLink(code, ref);

  if (query.sent === "1") {
    return (
      <PublicFrame brand={await getBrand()}>
        <section className="card flex flex-col items-start gap-3 p-6 md:p-8">
          <span className="flex size-11 items-center justify-center rounded-lg bg-success-soft text-success">
            <CircleCheck aria-hidden="true" className="size-5" />
          </span>
          <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">Thank you</h1>
          <p role="status" className="text-[0.9375rem] leading-6">{`${program.name} has your details. If you get an email from ${program.name}, press the button in it to confirm they may contact you.`}</p>
        </section>
      </PublicFrame>
    );
  }
  if (!link) {
    return (
      <PublicFrame brand={await getBrand()}>
        <section className="card flex flex-col items-start gap-3 p-6 md:p-8">
          <span className="flex size-11 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
            <CircleOff aria-hidden="true" className="size-5" />
          </span>
          <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">This link is not active</h1>
          <p className="text-[0.9375rem] leading-6 text-muted-foreground">Ask the person who sent it to you for a new one.</p>
        </section>
      </PublicFrame>
    );
  }
  return (
    <PublicFrame brand={await getBrand()}>
      <div className="flex flex-col gap-2">
        <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">{`${link.partner} referred you to ${link.program}`}</h1>
        <p className="text-[0.9375rem] leading-6 text-muted-foreground">
          {`Tell us about your business and how to reach you. Someone from ${link.program} will contact you by email or phone.`}
        </p>
      </div>
      <ReferralForm action={referFromLink.bind(null, code, ref)} source="link" purposes={PURPOSES} ticks={consentTicks(link.program, "link")} program={link.program} />
    </PublicFrame>
  );
}
