import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { cache, type ReactNode } from "react";
import { BusinessBar } from "@/components/booking/business-bar";
import { ApplicationSteps } from "@/components/funding/apply/application-steps";
import { OwnerDone, OwnerSteps } from "@/components/funding/apply/owner-steps";
import { heldGroups, startStep } from "@/components/funding/apply/steps";
import { DocumentItem, LinkPage } from "@/components/funding/link-page";
import type { OnRecordChoices } from "@/components/funding/portal-footer";
import { FileHero, WhatYouSigned } from "@/components/funding/portal-file";
import { codeNotice, PortalCodeStep } from "@/components/funding/portal-code-step";
import { CERTIFICATION } from "@/lib/funding/application-pdf";
import { composeApplication, shownHash } from "@/lib/funding/application-server";
import { stillApplying } from "@/lib/funding/fee-agreement";
import { intakePage } from "@/lib/funding/intake-server";
import { isItemKey, itemOf } from "@/lib/funding/items";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { isRoutePipeline } from "@/lib/funding/phases";
import { feeLine, fileSummary, hoursLine, neededGroups, nothingAsked, portalDate, signedCards, statementsLine, stillAsked, withOfferTerms } from "@/lib/funding/portal";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { DEMO_COOKIE, demoCode, IDENTITY_COOKIE, linkIdentityState } from "@/lib/signing/identity";
import { portalDisclosure } from "@/lib/signing/steps";
import { isLinkToken } from "@/lib/proposals/token";
import { formatMoneyShort } from "@/lib/money";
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
// held boxes on every page. Task F1-10: step 5 shows the application's own words as its PDF prints them, the lines the sign route keeps (C460);
// What you signed says when a permission stopped (C440) and shows the application's kept text (C441). Task F1-8 (C472): step 5 posts the hash
// of the very lines it renders, so the sign route refuses a signature over lines that changed after the page loaded. Task F1-11 part B (C477):
// each offer card says our fee as the client agreed it, or no fee and why (portalView's offerFees, portal.ts feeLine). ES-2a fix round 1
// (item 1): every sign stop (the application's, an owner's, the fee agreement's) shows the emailed code step first (PortalCodeStep, plain
// forms to /d/<token>/code); reading its state records nothing, and the page never sends a code by itself.
const resolve = cache((token: string) => resolveDocumentLink(createAdminSupabase(), token)); // one lookup for the metadata and the page

export async function generateMetadata({ params }: PageProps<"/d/[token]">): Promise<Metadata> {
  const link = await resolve((await params).token);
  return link ? { title: { absolute: `${LINK_COPY.heading} ${link.business}` } } : {};
}

const text = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value : null);
const SIGN_BOXES: string[] = ["data_sharing", "credit_pull", "fee_terms"]; // the boxes ticked with the signature (§12; the sign route's)
const OWNER_BOXES: string[] = ["data_sharing", "credit_pull"]; // F2-C2: an owner's, never a fee
const HOME = ["home_street", "home_city", "home_state", "home_zip", "home_phone"] as const;
// EN908 (M5): who listed the owner, on which business's application; EN913: the deal's company, else its contact's (the application's legal
// name), as the application itself reads it
const ownerLead = (applicant: string | null, business: string | null) =>
  applicant && business ? LINK_COPY.ownerLeadNamed.replace("{applicant}", applicant).replace("{business}", business) : LINK_COPY.ownerLead;

// §11.3's summary for the notes, by the client's booking slug (funding_intake_view, as the public page reads it); null without one.
async function noteSummary(clientId: number) {
  const { data, error } = await createAdminSupabase().from("clients").select("booking_slug").eq("id", clientId).maybeSingle();
  if (error) throw Object.assign(new Error("Could not read the application's page"), { code: error.code });
  const slug = (data as { booking_slug: string | null } | null)?.booking_slug;
  return slug ? ((await intakePage(slug))?.summary ?? null) : null;
}

export default async function DocumentLinkPage({ params, searchParams }: PageProps<"/d/[token]">) {
  const { token } = await params;
  const link = (await resolve(token)) ?? notFound();
  const db = scopedDb(createAdminSupabase(), link.clientId);
  // ES-2a fix round 1 (item 1): the code step for a sign stop, with this browser's pass (its cookie) and the code route's outcome
  const query = await searchParams;
  const fromCode = typeof query.code === "string" || typeof query.code_error === "string";
  const identity = async (level?: 3) => {
    const jar = await cookies();
    const session = jar.get(IDENTITY_COOKIE)?.value;
    const state = await linkIdentityState(db, token, isLinkToken(session) ? session : null);
    const demo = demoCode(state, jar.get(DEMO_COOKIE)?.value); // fix round 2 (I1): a typed demo client's code, shown, never emailed
    return <PortalCodeStep base={`/d/${token}/code`} state={state} notice={codeNotice(query.code_error, query.code)} level={level} demo={demo} />;
  };
  const [view, portal] = await Promise.all([linkView(db, link), portalView(db, link, token)]);
  const funding = portal.pack === "funding";
  const terms = new Map(portal.offerTerms.map((t) => [t.offerId, t]));
  const common = {
    documents: view.documents,
    authorizations: view.authorizations,
    // F2-2a: each offer with its How often, about a month and a choice recorded on a call, joined by offer id as the fees are
    offers: view.offers.map((offer) => withOfferTerms(offer, terms.get(offer.id), link.timeZone)),
    empty: nothingAsked(view, portal),
    footer: portal.footer,
    privacyUrl: portal.privacyUrl,
    preferences: funding && { emailMarketing: portal.consents.emailMarketing?.status ?? null, texts: portal.consents.texts?.status ?? null },
    canClose: funding && portal.file?.status === "open",
    // Task F1-11 part B (C477, release condition): each offer card's fee, joined to the offers by id (one offer set, F1-2j)
    fees: Object.fromEntries(portal.offerFees.flatMap((fee) => {
      const line = feeLine(fee, link.timeZone);
      return line ? [[fee.offerId, line]] : [];
    })),
  };
  const held = heldGroups(portal.heldBoxes);
  // F2-B (§5.2 (c)): the fee agreement still to sign on a link that asks no application to sign (stillApplying, the sign route's own rule),
  // on an open file (EN901, M5): its own Sign stop, with the points and the disclosure it shows hashed as the sign route builds them again
  const agreementBox =
    funding && portal.file?.status === "open" && !stillApplying(portal.application) ? view.authorizations.find((box) => box.agreement && !box.done) : undefined;
  const agreementProps = async () => {
    const lines = (await portalDisclosure(db, link.business)).lines;
    const now = new Date();
    return agreementBox?.clauses
      ? { requestId: agreementBox.requestId, clauses: agreementBox.clauses, disclosure: lines, today: portalDate(now.toISOString(), link.timeZone, true), shown: shownHash([...agreementBox.clauses], lines), identity: await identity(3) }
      : null;
  };
  // F2-C2 (funding F-2 spec §6.3, §6.4): an owner's own link, while their copy is unsigned on an open file: their three stops, with their own
  // copy as the sign route composes it for them (only their own last 4) and their two permissions, never a fee. EN908 (I2): every link of
  // another contact on the deal ends here, so none reaches the link page's boxes: signed, the day and what they signed; closed, or no
  // longer a 20%+ owner, one plain line
  const owner = funding ? portal.owner : null;
  if (owner) {
    const footer = { line: portal.footer, privacyUrl: portal.privacyUrl, preferences: common.preferences as OnRecordChoices };
    const done = (line: string, children?: ReactNode) => (
      <OwnerDone business={link.business} logoUrl={portal.logoUrl} phone={portal.specialist.phone} line={line} footer={footer}>
        {children}
      </OwnerDone>
    );
    const signedAt = portal.applications.map((a) => a.signedAt).sort((x, y) => Date.parse(y) - Date.parse(x))[0];
    // F2-J (ruling EN941, 7): their photo ID is asked on their own link, with their numbers; signed first, it is what is left
    const toUpload = view.documents.filter((d) => d.status === "needed" || d.status === "replace");
    if (portal.application.signed && signedAt) {
      const on = portalDate(signedAt, link.timeZone, true);
      return done(
        (toUpload.length > 0 ? LINK_COPY.ownerSignedUpload : LINK_COPY.ownerSigned).replace("{date}", on),
        <>
          {toUpload.length > 0 && (
            <ul aria-label={LINK_COPY.ownerDocuments} className="flex max-w-[38rem] flex-col gap-3">
              {toUpload.map((item) => (
                <DocumentItem key={item.requestId} item={item} />
              ))}
            </ul>
          )}
          <WhatYouSigned cards={signedCards(portal, view.authorizations, link.timeZone)} />
        </>,
      );
    }
    if (!owner.open) return done(LINK_COPY.ownerClosed);
    if (!owner.signs || !stillApplying(portal.application) || link.opportunityId === null) return done(LINK_COPY.ownerNotSigning);
    const now = new Date();
    const a = portal.application.answers;
    const copy = await composeApplication(db, link.opportunityId, link.business, link.contactId).catch((caught: unknown) =>
      (caught as { code?: unknown })?.code === "NOT_FOUND" ? null : Promise.reject(caught),
    );
    const document = copy?.text ?? [];
    const disclosure = (await portalDisclosure(db, link.business)).lines;
    const home = Object.fromEntries(HOME.map((k) => [k, text(a[k]) ?? ""]));
    // ES-2a fix round 1 (item 1): back from the code step (its 303), on the Sign stop where it was asked
    const startAt = fromCode ? 3 : HOME.slice(0, 4).some((k) => !text(a[k])) ? 1 : (portal.details.asked && !portal.details.done) || toUpload.length > 0 ? 2 : 3;
    return (
      <OwnerSteps
        business={link.business}
        logoUrl={portal.logoUrl}
        intro={ownerLead(owner.applicant, owner.business ?? text(a.legal_name))}
        startAt={startAt}
        home={home}
        details={portal.details}
        documents={view.documents}
        boxes={view.authorizations.filter((box) => OWNER_BOXES.includes(box.kind))}
        disclosure={disclosure}
        document={document}
        heading={[text(a.dba) ?? text(a.legal_name), typeof a.amount_cents === "number" ? formatMoneyShort(a.amount_cents) : null].filter(Boolean).join(" · ")}
        certification={CERTIFICATION}
        today={portalDate(now.toISOString(), link.timeZone, true)}
        shown={shownHash(document, disclosure)}
        footer={footer}
        identity={await identity()}
      />
    );
  }
  const applying = funding && stillApplying(portal.application) && portal.file?.status === "open";
  if (applying) {
    const now = new Date();
    // C460: the application's words now, composed as the sign route composes them, so step 5 shows every line the signature keeps
    const [summary, application] = await Promise.all([
      noteSummary(link.clientId),
      // a deal or applicant no longer there: no words to show, and the sign route answers that it can no longer be signed here (EN674 M7)
      link.opportunityId === null ? null : composeApplication(db, link.opportunityId, link.business).catch((caught: unknown) => ((caught as { code?: unknown })?.code === "NOT_FOUND" ? null : Promise.reject(caught))),
    ]);
    const document = application?.text ?? [];
    const disclosure = (await portalDisclosure(db, link.business)).lines; // C448 (EN724): the lines the portal's sign route records (version 3)
    return (
      <ApplicationSteps
        business={link.business}
        logoUrl={portal.logoUrl}
        startAt={fromCode ? 5 : startStep({ answers: portal.application.answers, detailsDone: portal.details.done || !portal.details.asked, documents: view.documents })}
        answers={portal.application.answers}
        summary={summary}
        held={held}
        documents={view.documents}
        helpers={Object.fromEntries(portal.items.map((i) => [i.requestId, i.itemKey && i.itemKey !== "other" && isItemKey(i.itemKey) ? itemOf(i.itemKey).helper : null]))}
        details={portal.details}
        boxes={view.authorizations.filter((box) => SIGN_BOXES.includes(box.kind))}
        disclosure={disclosure}
        document={document}
        certification={CERTIFICATION}
        today={portalDate(now.toISOString(), link.timeZone, true)}
        todayIso={localDate(now, link.timeZone)}
        shown={shownHash(document, disclosure)}
        identity={await identity()}
        footer={{ line: portal.footer, privacyUrl: portal.privacyUrl, preferences: common.preferences as OnRecordChoices, canClose: common.canClose }}
      />
    );
  }
  const file = funding && !common.empty && portal.file && isRoutePipeline(portal.file.pipeline) ? portal.file : null;
  if (!file) {
    return (
      <main className="mx-auto w-full max-w-[72ch] px-4 py-10 [overflow-wrap:anywhere] sm:px-6">
        <h1 className="page-title">{`${LINK_COPY.heading} ${view.business}`}</h1>
        <LinkPage {...common} held={held} agreement={agreementBox ? await agreementProps() : null} />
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
  const signed = signedCards(portal, view.authorizations, tz);
  return (
    <>
      <BusinessBar business={link.business} phone={portal.specialist.phone} logoUrl={portal.logoUrl} />
      <main className="mx-auto w-full max-w-5xl px-8 py-12 [overflow-wrap:anywhere] max-md:px-4 max-md:py-6">
        <LinkPage
          {...common}
          held={held}
          agreement={agreementBox ? await agreementProps() : null}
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
            statements: statementsLine(portal.statements, tz), // C470
          }}
        />
      </main>
    </>
  );
}
