import { ArrowRight, FilePenLine, Inbox, Send } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CopyLink } from "@/components/partners/copy-link";
import { PortalFrame } from "@/components/partners/portal-frame";
import { ReferralWord } from "@/components/partners/referral-word";
import { buttonVariants } from "@/components/ui/button";
import { appUrl } from "@/lib/app-url";
import { partnerPath } from "@/lib/partners/auth";
import { documentsToDo, partnerDocuments } from "@/lib/partners/documents-portal";
import { cookieToken, programByCode, readSession, signInPath } from "@/lib/partners/portal";
import { partnerReferrals } from "@/lib/partners/referrals";
import { getBrand } from "@/lib/brand";

export const metadata: Metadata = { title: { absolute: "Partner portal" }, robots: { index: false, follow: false } };

const day = (iso: string, timeZone: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone }).format(new Date(iso));

// The partner's home (Task 94a; Task 94b, spec §9.7): refer a business or share the referral link, the five newest referrals with their
// words, this month's counts, and who they are. Everything comes from partner_session_read and partner_referrals_list, which return only
// the signed-in person's own partner. No amounts, fees or rates.
export default async function PartnerHome({ params }: PageProps<"/partners/[code]">) {
  const { code } = await params;
  const program = (await programByCode(code)) ?? notFound();
  const session = await readSession(code);
  if (!session) redirect(signInPath(code));
  const token = await cookieToken();
  const [list, docs] = await Promise.all([partnerReferrals(code, token, { limit: 5 }), partnerDocuments(code, token)]);
  if (!list || !docs) redirect(signInPath(code));
  const toDo = documentsToDo(docs);
  const first = session.person.trim().split(/\s+/)[0] ?? session.person;
  return (
    <PortalFrame brand={await getBrand()} code={code} current="home" program={program.name} person={session.person} earns={session.earns} signOut={{ action: partnerPath(code, "/sign-out"), csrf: session.csrf }}>
      <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">{`Welcome, ${first}`}</h1>
      <p className="mt-1 text-[0.9375rem] leading-6 text-muted-foreground">{`This is your partner portal for ${program.name}.`}</p>
      {toDo > 0 && (
        <p className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-brand-soft px-4 py-3 text-sm text-brand-strong">
          <FilePenLine aria-hidden="true" className="size-4 shrink-0" />
          <span>{toDo === 1 ? "You have a document to sign." : "You have 2 documents to sign."}</span>
          <Link href={partnerPath(code, "/documents")} className="inline-flex min-h-6 items-center font-medium underline underline-offset-4">
            Open your documents
          </Link>
        </p>
      )}
      <div className="mt-7 grid items-start gap-6 md:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <section aria-labelledby="refer-heading" className="card flex flex-col gap-4 p-5 md:p-6">
            <div className="flex flex-col gap-1">
              <h2 id="refer-heading" className="section-title">
                Send us a business
              </h2>
              <p className="max-w-[60ch] text-sm text-muted-foreground">
                Refer a business owner who asked to hear about funding, or share your link so they can send their own details.
              </p>
            </div>
            <div>
              <Link href={partnerPath(code, "/refer")} className={buttonVariants({ size: "lg" }) + " min-h-11 px-5"}>
                <Send aria-hidden="true" />
                Refer a business
              </Link>
            </div>
            <div className="flex flex-col gap-1.5 border-t pt-4">
              <h3 className="text-sm font-medium">Your referral link</h3>
              <CopyLink url={appUrl(partnerPath(code, `/r/${list.refCode}`))} label="Copy your referral link" />
            </div>
          </section>
          <section aria-labelledby="referrals-heading" className="card flex flex-col">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 pt-5 md:px-6">
              <h2 id="referrals-heading" className="section-title">
                Your referrals
              </h2>
              <p className="meta tabular-nums">{`This month: ${list.monthSent} sent, ${list.monthFunded} funded`}</p>
            </div>
            {list.rows.length > 0 ? (
              <>
                <ul className="mt-3 divide-y border-t">
                  {list.rows.map((r, i) => (
                    <li key={i} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-3 md:px-6">
                      <div className="flex min-w-0 flex-col">
                        <span className="font-medium">{r.business}</span>
                        <span className="meta">{`${r.owner} · ${day(r.date, program.timezone)}`}</span>
                      </div>
                      <ReferralWord word={r.word} />
                    </li>
                  ))}
                </ul>
                <div className="border-t px-5 py-3 md:px-6">
                  <Link href={partnerPath(code, "/referrals")} className="inline-flex min-h-6 items-center gap-1 text-sm font-medium underline-offset-4 hover:underline">
                    See all referrals
                    <ArrowRight aria-hidden="true" className="size-4" />
                  </Link>
                </div>
              </>
            ) : (
              <div className="flex flex-col items-start gap-2 px-5 py-8 md:px-6">
                <span className="mb-2 flex size-11 items-center justify-center rounded-lg bg-brand-soft text-brand">
                  <Inbox aria-hidden="true" className="size-5" />
                </span>
                <p className="text-base font-semibold">Your referrals will show here</p>
                <p className="max-w-[52ch] text-muted-foreground">Each business you refer will be listed here with where it stands.</p>
              </div>
            )}
          </section>
        </div>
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
