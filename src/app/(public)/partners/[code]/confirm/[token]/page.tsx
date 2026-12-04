import { CircleCheck, CircleOff, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PORTAL_BUTTON, PublicFrame } from "@/components/partners/portal-frame";
import { partnerPath } from "@/lib/partners/auth";
import { programByCode } from "@/lib/partners/portal";
import { confirmWords } from "@/lib/partners/referral-form";
import { confirmation } from "@/lib/partners/referrals";
import { getBrand } from "@/lib/brand";

export const metadata: Metadata = { title: { absolute: "Confirm" }, robots: { index: false, follow: false } };

// The business owner's confirmation (Task 94b; spec §9.2): the emailed link opens this page, which only shows a button, so a mail scanner
// that opens links records nothing. The button posts to ./yes, which records the owner's own email and voice consent once.
export default async function ConfirmPage({ params, searchParams }: PageProps<"/partners/[code]/confirm/[token]">) {
  const { code, token } = await params;
  const query = await searchParams;
  const program = (await programByCode(code)) ?? notFound();
  if (query.done === "1") {
    return (
      <PublicFrame brand={await getBrand()}>
        <section className="card flex flex-col items-start gap-3 p-6 md:p-8">
          <span className="flex size-11 items-center justify-center rounded-lg bg-success-soft text-success">
            <CircleCheck aria-hidden="true" className="size-5" />
          </span>
          <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">Thank you</h1>
          <p role="status" className="text-[0.9375rem] leading-6">{`${program.name} will contact you by email or phone about funding for your business.`}</p>
        </section>
      </PublicFrame>
    );
  }
  const found = await confirmation(code, token);
  if (!found) {
    return (
      <PublicFrame brand={await getBrand()}>
        <section className="card flex flex-col items-start gap-3 p-6 md:p-8">
          <span className="flex size-11 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
            <CircleOff aria-hidden="true" className="size-5" />
          </span>
          <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">This link has expired or was already used</h1>
          <p className="text-[0.9375rem] leading-6 text-muted-foreground">{`If you still want to hear from ${program.name}, reply to their email.`}</p>
        </section>
      </PublicFrame>
    );
  }
  return (
    <PublicFrame brand={await getBrand()}>
      <section className="card flex flex-col gap-5 p-6 md:p-8">
        <div className="flex flex-col gap-2">
          <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">{`Hear from ${found.program} about funding`}</h1>
          <p className="text-[0.9375rem] leading-6 text-muted-foreground">{`${found.partner} referred ${found.business} to ${found.program}.`}</p>
        </div>
        <form method="post" action={partnerPath(code, `/confirm/${token}/yes`)} className="flex flex-col gap-4">
          <p className="text-base">{confirmWords(found.program, found.business)}</p>
          <button type="submit" className={PORTAL_BUTTON}>
            Yes, contact me
          </button>
        </form>
        <p className="meta flex items-start gap-2">
          <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {"We never text you about funding. If you did not ask for this, close this page and nothing changes."}
        </p>
      </section>
    </PublicFrame>
  );
}
