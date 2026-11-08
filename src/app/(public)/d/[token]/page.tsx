import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { BusinessBar } from "@/components/booking/business-bar";
import { LinkPage } from "@/components/funding/link-page";
import { FileHero, type SignedCard, WhatYouSigned } from "@/components/funding/portal-file";
import { isItemKey, itemOf } from "@/lib/funding/items";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { isRoutePipeline } from "@/lib/funding/phases";
import { fileSummary, hoursLine, neededGroups, nothingAsked, portalDate, stillAsked } from "@/lib/funding/portal";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { linkView, portalView, resolveDocumentLink } from "@/lib/vault/link";

// The private link a funding or credit-repair client opens with no login (spec §7). The token is checked first; a dead or malformed
// one is the same 404 (not-found.tsx). The page names the business and nothing about how it is built, and its client part gets the
// titles, statuses and published texts only: no token, no file, no id but the requests'. Task F1-5a: a link with nothing asked says so, and
// every link has the footer. Task F1-5b: a funding file shows the file view (funding spec §13.2), unless the link still asks an unfinished
// application (that page stays as it is until F1-4) or nothing at all; the footer's funding question and Close my file are a funding link's
// only, Close my file an open deal's only (C431), and the preferences start from what is on record (C430).
const resolve = cache((token: string) => resolveDocumentLink(createAdminSupabase(), token)); // one lookup for the metadata and the page

export async function generateMetadata({ params }: PageProps<"/d/[token]">): Promise<Metadata> {
  const link = await resolve((await params).token);
  return link ? { title: { absolute: `${LINK_COPY.heading} ${link.business}` } } : {};
}

const text = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value : null);

export default async function DocumentLinkPage({ params }: PageProps<"/d/[token]">) {
  const { token } = await params;
  const link = (await resolve(token)) ?? notFound();
  const db = scopedDb(createAdminSupabase(), link.clientId);
  const [view, portal] = await Promise.all([linkView(db, link), portalView(db, link, token)]);
  const funding = portal.pack === "funding";
  const common = {
    documents: view.documents,
    authorizations: view.authorizations,
    offers: view.offers,
    empty: nothingAsked(view, portal),
    footer: portal.footer,
    privacyUrl: portal.privacyUrl,
    preferences: funding && { emailMarketing: portal.consents.emailMarketing?.status ?? null, texts: portal.consents.texts?.status ?? null },
    canClose: funding && portal.file?.status === "open",
  };
  const file =
    funding && !common.empty && portal.file && isRoutePipeline(portal.file.pipeline) && !(portal.application.asked && !portal.application.signed) ? portal.file : null;
  if (!file) {
    return (
      <main className="mx-auto w-full max-w-[72ch] px-4 py-10 [overflow-wrap:anywhere] sm:px-6">
        <h1 className="page-title">{`${LINK_COPY.heading} ${view.business}`}</h1>
        <LinkPage {...common} />
      </main>
    );
  }

  // the file view (§13.2): the records first (portal.ts), every word from LINK_COPY, the view or the records
  const tz = link.timeZone;
  const fromLender = new Set(portal.items.filter((i) => i.fromLender).map((i) => i.requestId));
  const documents = stillAsked(view.documents, portal.items, file.status === "won"); // a funded file asks no lender's item (EN696 M2)
  const toUpload = documents.filter((d) => d.status === "needed" || d.status === "replace");
  const company = text(portal.application.answers.dba) ?? text(portal.application.answers.legal_name);
  const summary = fileSummary({
    file,
    offers: view.offers,
    needed: toUpload.length,
    lenderNeeded: toUpload.filter((d) => fromLender.has(d.requestId)).length,
    company,
    phone: portal.specialist.phone,
    timeZone: tz,
  });
  const extras = Object.fromEntries(
    portal.items.map((i) => [
      i.requestId,
      {
        due: i.dueOn ? LINK_COPY.due.replace("{date}", portalDate(i.dueOn, tz)) : null,
        helper: i.itemKey && i.itemKey !== "other" && isItemKey(i.itemKey) ? itemOf(i.itemKey).helper : null,
      },
    ]),
  );
  const boxes = new Map(view.authorizations.map((box) => [box.requestId, box]));
  const signed: SignedCard[] = [
    ...(file.signedAt ? [{ key: "application", title: LINK_COPY.signedApplication, date: portalDate(file.signedAt, tz, true), text: null }] : []),
    ...portal.signed.flatMap((s) => {
      const box = boxes.get(s.requestId);
      return box ? [{ key: String(s.requestId), title: box.title, date: portalDate(s.agreedAt, tz, true), text: { body: box.body, version: s.version, scope: box.scope } }] : [];
    }),
  ];
  return (
    <>
      <BusinessBar business={link.business} phone={portal.specialist.phone} logoUrl={portal.logoUrl} />
      <main className="mx-auto w-full max-w-5xl px-8 py-12 [overflow-wrap:anywhere] max-md:px-4 max-md:py-6">
        <LinkPage
          {...common}
          documents={documents}
          file={{
            hero: (
              <FileHero
                company={company}
                title={summary.title}
                lead={summary.lead}
                stops={summary.stops}
                current={summary.current}
                specialist={{ ...portal.specialist, hours: hoursLine(portal.specialist.hours, tz) }}
              />
            ),
            signed: <WhatYouSigned cards={signed} />,
            first: summary.first,
            lost: summary.lost,
            groups: neededGroups(documents, portal.items),
            extras,
          }}
        />
      </main>
    </>
  );
}
