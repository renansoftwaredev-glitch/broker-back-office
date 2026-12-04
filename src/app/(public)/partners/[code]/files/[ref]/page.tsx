import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AgentUpload } from "@/components/partners/agent-upload";
import { PortalFrame } from "@/components/partners/portal-frame";
import { getBrand } from "@/lib/brand";
import { partnerPath } from "@/lib/partners/auth";
import { agentFileView } from "@/lib/partners/files";
import { readAgentFile } from "@/lib/partners/files-server";
import { cookieToken, programByCode, readSession, signInPath } from "@/lib/partners/portal";

export const metadata: Metadata = { title: "File", robots: { index: false, follow: false } };

// Broker P1 Task 6 (spec 6.2 step 5, 6.4): one of the agent's files. Where it stands, what it waits on (with an upload for each while the file
// is open), the published offers with their terms and never the lender, funded, the agent's commission, and the names of their own uploads.
// Another agent's file, or a missing one, is Not found; the owner's documents are never shown or downloadable here.
export default async function AgentFilePage({ params, searchParams }: PageProps<"/partners/[code]/files/[ref]">) {
  const { code, ref } = await params;
  const query = await searchParams;
  const program = (await programByCode(code)) ?? notFound();
  const session = await readSession(code);
  if (!session) redirect(signInPath(code));
  if (!/^[1-9][0-9]{0,15}$/.test(ref)) notFound();
  const raw = (await readAgentFile(code, await cookieToken(), Number(ref))) ?? notFound();
  const view = agentFileView(raw, program.timezone);
  const open = raw.state === "open";
  return (
    <PortalFrame brand={await getBrand()} code={code} current="referrals" program={program.name} person={session.person} earns={session.earns} signOut={{ action: partnerPath(code, "/sign-out"), csrf: session.csrf }}>
      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">{view.business}</h1>
          <p className="meta">{`Sent ${view.opened}`}</p>
        </div>
        {query.sent === "1" && (
          <p role="status" className="rounded-lg bg-info-soft px-4 py-3 text-sm text-info">
            We received your file. Add any documents you have below.
          </p>
        )}
        <section aria-labelledby="where-heading" className="card flex flex-col gap-2 p-5">
          <h2 id="where-heading" className="section-title">
            Where it stands
          </h2>
          <p className="text-base font-medium">{view.headline}</p>
          {view.funded && <p className="text-sm">{`Funded: ${view.funded}`}</p>}
        </section>
        {open && (
          <section aria-labelledby="waiting-heading" className="card flex flex-col gap-4 p-5">
            <h2 id="waiting-heading" className="section-title">
              Documents
            </h2>
            {view.waiting.length === 0 ? (
              <p className="meta">Nothing is waiting right now.</p>
            ) : (
              <ul className="flex flex-col gap-4">
                {view.waiting.map((w) => (
                  <li key={w.requestId}>
                    <AgentUpload code={code} fileRef={Number(ref)} requestId={w.requestId} label={w.label} csrf={session.csrf} />
                  </li>
                ))}
              </ul>
            )}
            <AgentUpload code={code} fileRef={Number(ref)} requestId={null} label="Another document" csrf={session.csrf} />
          </section>
        )}
        {view.offers.length > 0 && (
          <section aria-labelledby="offers-heading" className="card flex flex-col gap-3 p-5">
            <h2 id="offers-heading" className="section-title">
              Offers
            </h2>
            <ul className="divide-y">
              {view.offers.map((o, i) => (
                <li key={i} className="grid grid-cols-2 gap-x-4 gap-y-1 py-3 text-sm md:grid-cols-4">
                  <span>{`Amount: ${o.amount}`}</span>
                  <span>{`Term: ${o.term}`}</span>
                  <span>{`Payment: ${o.payment}`}</span>
                  <span>{`Total cost: ${o.total}`}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {view.commission && (
          <section aria-labelledby="commission-heading" className="card flex flex-col gap-1 p-5">
            <h2 id="commission-heading" className="section-title">
              Your commission
            </h2>
            <p className="text-sm">{`Expected: ${view.commission.expected}`}</p>
            <p className="text-sm">{`Paid: ${view.commission.paid}`}</p>
          </section>
        )}
        {view.uploads.length > 0 && (
          <section aria-labelledby="uploads-heading" className="card flex flex-col gap-2 p-5">
            <h2 id="uploads-heading" className="section-title">
              What you uploaded
            </h2>
            <ul className="flex flex-col gap-1 text-sm">
              {view.uploads.map((u, i) => (
                <li key={i}>{`${u.name} · ${u.at}`}</li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </PortalFrame>
  );
}
