import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { BusinessBar } from "@/components/booking/business-bar";
import { ApplicationSteps } from "@/components/funding/apply/application-steps";
import { heldGroups, startStep } from "@/components/funding/apply/steps";
import { LinkPage } from "@/components/funding/link-page";
import type { OnRecordChoices } from "@/components/funding/portal-footer";
import { intakePage } from "@/lib/funding/intake-server";
import { FileHero, type SignedCard, WhatYouSigned } from "@/components/funding/portal-file";
import { connectionProviders } from "@/lib/automation/needs";
import { isItemKey, itemOf } from "@/lib/funding/items";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { isRoutePipeline } from "@/lib/funding/phases";
import { fileSummary, hoursLine, neededGroups, nothingAsked, portalDate, stillAsked } from "@/lib/funding/portal";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { type ScopedDb, scopedDb } from "@/lib/sync/scoped-db";
import { disclosureText } from "@/lib/signing/disclosure";
import { localDate } from "@/lib/time";
import { linkView, portalView, resolveDocumentLink } from "@/lib/vault/link";

// The private link a funding or credit-repair client opens with no login (spec §7). The token is checked first; a dead or malformed
// one is the same 404 (not-found.tsx). The page names the business and nothing about how it is built, and its client part gets the
// titles, statuses and published texts only: no token, no file, no id but the requests'. Task F1-5a: a link with nothing asked says so, and
// every link has the footer. Task F1-5b: a funding file shows the file view (funding spec §13.2), unless the link still asks an unfinished
// application (that page stays as it is until F1-4) or nothing at all; the footer's funding question and Close my file are a funding link's
// only, Close my file an open deal's only (C431), and the preferences start from what is on record (C430). Task F1-4: while the application is
// unfinished on an open funding file, the page is its steps 2 to 5 (§11, §17.4), with the boxes held from step 1 (C419), §11.3's summary for
// the notes, the permissions signed with it, and exactly the disclosure signing's consent hashes (C425); the footer's preferences show the
// held boxes on every page.
const resolve = cache((token: string) => resolveDocumentLink(createAdminSupabase(), token)); // one lookup for the metadata and the page

export async function generateMetadata({ params }: PageProps<"/d/[token]">): Promise<Metadata> {
  const link = await resolve((await params).token);
  return link ? { title: { absolute: `${LINK_COPY.heading} ${link.business}` } } : {};
}

const text = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value : null);
const SIGN_BOXES: string[] = ["data_sharing", "credit_pull", "fee_terms"]; // the boxes ticked with the signature (§12; the sign route's)

// The address disclosureText names for withdrawing (C425): the client's connected email account, read as signing's businessEmail reads it
// for consentStep, whose SHA-256 of the lines is the recorded consent; "" when none is connected. No sender is made here (an email path is
// one that gets a sender: tests/unit/funding/email-paths.test.ts). funding-apply.spec.ts checks the lines shown hash to the recorded consent.
async function replyTo(db: ScopedDb): Promise<string> {
  const settings = await db.select("messaging_settings", "email_provider").maybeSingle();
  if (settings.error) throw Object.assign(new Error("Could not read the sending settings"), { code: settings.error.code });
  const chosen = settings.data as { email_provider: string | null } | null;
  if (!chosen?.email_provider) return "";
  const provider = connectionProviders(["email_provider"], { email_provider: chosen.email_provider, sms_provider: null })[0]!;
  const connection = await db.select("connections", "status, account_ref").eq("provider", provider).maybeSingle();
  if (connection.error) throw Object.assign(new Error("Could not read the email connection"), { code: connection.error.code });
  const row = connection.data as { status: string; account_ref: string | null } | null;
  return row?.status === "connected" && row.account_ref ? row.account_ref : "";
}

// §11.3's summary for the notes, by the client's booking slug (funding_intake_view, as the public page reads it); null without one.
async function noteSummary(clientId: number) {
  const { data, error } = await createAdminSupabase().from("clients").select("booking_slug").eq("id", clientId).maybeSingle();
  if (error) throw Object.assign(new Error("Could not read the application's page"), { code: error.code });
  const slug = (data as { booking_slug: string | null } | null)?.booking_slug;
  return slug ? ((await intakePage(slug))?.summary ?? null) : null;
}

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
  const held = heldGroups(portal.heldBoxes);
  const applying = funding && portal.application.asked && !portal.application.signed && portal.file?.status === "open";
  if (applying) {
    const now = new Date();
    const [summary, address] = await Promise.all([noteSummary(link.clientId), replyTo(db)]);
    return (
      <ApplicationSteps
        business={link.business}
        logoUrl={portal.logoUrl}
        startAt={startStep({ answers: portal.application.answers, detailsDone: portal.details.done || !portal.details.asked, documents: view.documents })}
        answers={portal.application.answers}
        summary={summary}
        held={held}
        documents={view.documents}
        helpers={Object.fromEntries(portal.items.map((i) => [i.requestId, i.itemKey && i.itemKey !== "other" && isItemKey(i.itemKey) ? itemOf(i.itemKey).helper : null]))}
        details={portal.details}
        boxes={view.authorizations.filter((box) => SIGN_BOXES.includes(box.kind))}
        disclosure={disclosureText({ name: link.business, replyTo: address })} // C425: the lines consentStep hashes for this signer
        today={portalDate(now.toISOString(), link.timeZone, true)}
        todayIso={localDate(now, link.timeZone)}
        footer={{ line: portal.footer, privacyUrl: portal.privacyUrl, preferences: common.preferences as OnRecordChoices, canClose: common.canClose }}
      />
    );
  }
  const file = funding && !common.empty && portal.file && isRoutePipeline(portal.file.pipeline) ? portal.file : null;
  if (!file) {
    return (
      <main className="mx-auto w-full max-w-[72ch] px-4 py-10 [overflow-wrap:anywhere] sm:px-6">
        <h1 className="page-title">{`${LINK_COPY.heading} ${view.business}`}</h1>
        <LinkPage {...common} held={held} />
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
          held={held}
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
