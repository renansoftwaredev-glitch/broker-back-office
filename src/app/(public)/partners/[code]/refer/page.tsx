import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PortalFrame } from "@/components/partners/portal-frame";
import { ReferralForm } from "@/components/partners/referral-form";
import { partnerPath } from "@/lib/partners/auth";
import { programByCode, readSession, signInPath } from "@/lib/partners/portal";
import { referFromPartner } from "@/lib/partners/referral-actions";
import { consentTicks, PURPOSES } from "@/lib/partners/referral-form";
import { getBrand } from "@/lib/brand";

export const metadata: Metadata = { title: { absolute: "Refer a business" }, robots: { index: false, follow: false } };

// "Refer a business" (Task 94b; spec §9.2, §9.7; mockup mock-partner-refer): the signed-in partner sends a business owner who asked to
// hear about funding. The owner is emailed to confirm; nothing is ever texted.
export default async function ReferPage({ params }: PageProps<"/partners/[code]/refer">) {
  const { code } = await params;
  const program = (await programByCode(code)) ?? notFound();
  const session = await readSession(code);
  if (!session) redirect(signInPath(code));
  return (
    <PortalFrame brand={await getBrand()} code={code} current="refer" program={program.name} person={session.person} earns={session.earns} signOut={{ action: partnerPath(code, "/sign-out"), csrf: session.csrf }}>
      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">Refer a business</h1>
          <p className="max-w-[62ch] text-[0.9375rem] leading-6 text-muted-foreground">
            {`Send us a business owner who asked to hear about funding. We email them to confirm, and someone from ${program.name} reaches out.`}
          </p>
        </div>
        <ReferralForm
          action={referFromPartner.bind(null, code)}
          source="form"
          purposes={PURPOSES}
          ticks={consentTicks(program.name, "form")}
          program={program.name}
          csrf={session.csrf}
        />
      </div>
    </PortalFrame>
  );
}
