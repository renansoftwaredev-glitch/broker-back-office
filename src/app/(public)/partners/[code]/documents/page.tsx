import { CircleCheck, PenLine, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { DocumentWord } from "@/components/partners/document-word";
import { PORTAL_BUTTON, PortalFrame } from "@/components/partners/portal-frame";
import { TinForm } from "@/components/partners/tin-form";
import { partnerPath } from "@/lib/partners/auth";
import { saveTaxpayerId } from "@/lib/partners/document-actions";
import { type DocumentState, partnerDocuments } from "@/lib/partners/documents-portal";
import { cookieToken, programByCode, readSession, signInPath } from "@/lib/partners/portal";
import { getBrand } from "@/lib/brand";

export const metadata: Metadata = { title: { absolute: "Your documents" }, robots: { index: false, follow: false } };

const day = (iso: string, timeZone: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone }).format(new Date(iso));

// What the page says after a post (a fixed list: nothing from the address bar is echoed)
const NOTES: Record<string, string> = {
  closed: "That document is not ready to sign. Reload the page to see where it stands.",
  retry: "Something went wrong. Please try again.",
  busy: "Too many tries. Wait 15 minutes and try again.",
};

// "Your documents" (Task 94c; spec §10.3; mockups mock-partner-documents and mock-partner-documents-done): the partner agreement and, for a
// partner who earns commission (EN212), the W-9.
// Everything comes from partner_documents_read (the session's own partner). The taxpayer ID goes into the vault through TinForm and is
// never shown here, only whether one is on file. No amounts, fees or rates.
export default async function DocumentsPage({ params, searchParams }: PageProps<"/partners/[code]/documents">) {
  const { code } = await params;
  const query = await searchParams;
  const program = (await programByCode(code)) ?? notFound();
  const session = await readSession(code);
  if (!session) redirect(signInPath(code));
  const docs = await partnerDocuments(code, await cookieToken());
  if (!docs) redirect(signInPath(code));
  const note = typeof query.error === "string" ? NOTES[query.error] : undefined;
  const w9 = docs.w9; // null when the partner earns no commission (EN212): no W-9 is asked for
  const signForm = (kind: "agreement" | "w9", label: string) => (
    <form method="post" action={partnerPath(code, `/documents/${kind}/sign`)}>
      <input type="hidden" name="csrf" value={session.csrf} />
      <button type="submit" className={PORTAL_BUTTON + " sm:w-auto"}>
        <PenLine aria-hidden="true" />
        {label}
      </button>
    </form>
  );
  const status = (doc: DocumentState, sent: string) =>
    doc.state === "signed" && doc.signed_at
      ? `You signed on ${day(doc.signed_at, program.timezone)}. A signed copy was emailed to you.`
      : doc.state === "closed"
        ? `This one is closed. Ask ${program.name} to send you a new one.`
        : doc.state === "not_sent"
          ? `${program.name} has not sent it yet.`
          : sent;

  return (
    <PortalFrame brand={await getBrand()} code={code} current="documents" program={program.name} person={session.person} earns={session.earns} signOut={{ action: partnerPath(code, "/sign-out"), csrf: session.csrf }}>
      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">Your documents</h1>
          <p className="max-w-[62ch] text-[0.9375rem] leading-6 text-muted-foreground">
            {w9 ? "Sign your partner agreement and your W-9 here. We need both before we can pay you." : "Sign your partner agreement here."}
          </p>
        </div>
        {query.saved === "1" && (
          <p role="status" className="flex items-start gap-2 rounded-lg bg-success-soft px-4 py-3 text-sm text-success">
            <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            Taxpayer ID saved.
          </p>
        )}
        {note && (
          <p role="alert" className="flex items-start gap-2 rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {note}
          </p>
        )}

        <Card
          id="agreement"
          title="Partner agreement"
          about={w9 ? `How referrals and commissions work between you and ${program.name}.` : `How referrals work between you and ${program.name}.`}
          state={docs.agreement.state}
        >
          <p className="text-sm text-muted-foreground">{status(docs.agreement, "Read it, then sign. It opens on the next page.")}</p>
          {docs.agreement.state === "to_sign" && signForm("agreement", "Sign the agreement")}
        </Card>

        {w9 && (
          <Card id="w9" title="W-9 tax form" about="The IRS asks us for your taxpayer ID before we pay commissions." state={w9.state}>
            {w9.state === "not_sent" ? (
              <p className="text-sm text-muted-foreground">{status(w9, "")}</p>
            ) : (
              <ol className="flex flex-col">
                <Step n={1} done={docs.tin !== null} title="Your taxpayer ID">
                  {docs.tin !== null ? (
                    <p className="text-sm text-muted-foreground">{`On file (${docs.tin === "ein" ? "EIN" : "SSN"}), stored encrypted. To change it, contact ${program.name}.`}</p>
                  ) : w9.state === "to_sign" ? (
                    <TinForm action={saveTaxpayerId.bind(null, code)} csrf={session.csrf} program={program.name} />
                  ) : (
                    <p className="text-sm text-muted-foreground">{`Not given. Ask ${program.name} to send you a new W-9.`}</p>
                  )}
                </Step>
                <Step n={2} done={w9.state === "signed"} title="Sign the W-9">
                  {w9.state === "to_sign" && docs.tin === null ? (
                    <p className="text-sm text-muted-foreground">Save your taxpayer ID first. Then you sign a form with your name, tax type and address.</p>
                  ) : (
                    <>
                      <p className="text-sm text-muted-foreground">{status(w9, "Your taxpayer ID is not printed on it. It opens on the next page.")}</p>
                      {w9.state === "to_sign" && signForm("w9", "Sign the W-9")}
                    </>
                  )}
                </Step>
              </ol>
            )}
          </Card>
        )}
      </div>
    </PortalFrame>
  );
}

function Card({ id, title, about, state, children }: { id: string; title: string; about: string; state: DocumentState["state"]; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-heading`} className="card flex flex-col gap-4 p-5 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex max-w-[56ch] flex-col gap-1">
          <h2 id={`${id}-heading`} className="section-title">
            {title}
          </h2>
          <p className="meta">{about}</p>
        </div>
        <DocumentWord state={state} />
      </div>
      {children}
    </section>
  );
}

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3.5 gap-y-1 border-t py-4 last:pb-0">
      <span
        aria-hidden="true"
        className={`flex size-7 items-center justify-center rounded-full text-[0.8125rem] font-semibold ${done ? "bg-success-soft text-success" : "bg-secondary"}`}
      >
        {done ? <CircleCheck className="size-3.5" /> : n}
      </span>
      <h3 className="leading-7 font-semibold">
        {title}
        {done && <span className="sr-only"> (done)</span>}
      </h3>
      <div className="col-start-2 flex flex-col gap-3.5">{children}</div>
    </li>
  );
}
