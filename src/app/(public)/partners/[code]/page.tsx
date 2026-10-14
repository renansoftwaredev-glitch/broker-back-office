import { Inbox } from "lucide-react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PortalFrame } from "@/components/partners/portal-frame";
import { partnerPath } from "@/lib/partners/auth";
import { programByCode, readSession, signInPath } from "@/lib/partners/portal";

export const metadata: Metadata = { title: { absolute: "Partner portal" }, robots: { index: false, follow: false } };

// The partner's home (Task 94a; spec §5): who they are and, until referrals arrive (Task 94b), where their referrals will show. Everything
// here comes from partner_session_read, which returns only the signed-in person's own partner. No amounts, fees or rates.
export default async function PartnerHome({ params }: PageProps<"/partners/[code]">) {
  const { code } = await params;
  const program = (await programByCode(code)) ?? notFound();
  const session = await readSession(code);
  if (!session) redirect(signInPath(code));
  const first = session.person.trim().split(/\s+/)[0] ?? session.person;
  return (
    <PortalFrame program={program.name} person={session.person} signOut={{ action: partnerPath(code, "/sign-out"), csrf: session.csrf }}>
      <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">{`Welcome, ${first}`}</h1>
      <p className="mt-1 text-[0.9375rem] leading-6 text-muted-foreground">{`This is your partner portal for ${program.name}.`}</p>
      <div className="mt-7 grid items-start gap-6 md:grid-cols-[minmax(0,1fr)_22rem]">
        <section aria-labelledby="referrals-heading" className="card flex flex-col items-start gap-2 px-6 py-10 md:px-8">
          <h2 id="referrals-heading" className="sr-only">
            Your referrals
          </h2>
          <span className="mb-2 flex size-11 items-center justify-center rounded-lg bg-brand-soft text-brand">
            <Inbox aria-hidden="true" className="size-5" />
          </span>
          <p className="text-base font-semibold">Your referrals will show here</p>
          <p className="max-w-[52ch] text-muted-foreground">Each business you refer will be listed here with where it stands.</p>
        </section>
        <section aria-labelledby="details-heading" className="card flex flex-col gap-4 p-5">
          <h2 id="details-heading" className="section-title">
            Your details
          </h2>
          <dl className="flex flex-col gap-3 text-sm">
            {[
              ["Partner", session.partner],
              ["Partner code", session.partnerCode],
              ["Your email", session.email],
            ].map(([label, value]) => (
              <div key={label} className="flex flex-col gap-0.5">
                <dt className="meta">{label}</dt>
                <dd className="[overflow-wrap:anywhere]">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="meta">{`To change these, contact ${program.name}.`}</p>
        </section>
      </div>
    </PortalFrame>
  );
}
