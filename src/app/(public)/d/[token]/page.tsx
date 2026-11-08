import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { LinkPage } from "@/components/funding/link-page";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { nothingAsked } from "@/lib/funding/portal";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { linkView, portalView, resolveDocumentLink } from "@/lib/vault/link";

// The private link a funding or credit-repair client opens with no login (spec §7). The token is checked first; a dead or malformed
// one is the same 404 (not-found.tsx). The page names the business and nothing about how it is built, and its client part gets the
// titles, statuses and published texts only: no token, no file, no id but the requests'. Task F1-5a: a link with nothing asked says so, and
// every link has the footer (the broker footer line, Email and text preferences, and Close my file when it has a deal).
const resolve = cache((token: string) => resolveDocumentLink(createAdminSupabase(), token)); // one lookup for the metadata and the page

export async function generateMetadata({ params }: PageProps<"/d/[token]">): Promise<Metadata> {
  const link = await resolve((await params).token);
  return link ? { title: { absolute: `${LINK_COPY.heading} ${link.business}` } } : {};
}

export default async function DocumentLinkPage({ params }: PageProps<"/d/[token]">) {
  const link = (await resolve((await params).token)) ?? notFound();
  const db = scopedDb(createAdminSupabase(), link.clientId);
  const [view, portal] = await Promise.all([linkView(db, link), portalView(db, link, (await params).token)]);
  return (
    <main className="mx-auto w-full max-w-[72ch] px-4 py-10 [overflow-wrap:anywhere] sm:px-6">
      <h1 className="page-title">{`${LINK_COPY.heading} ${view.business}`}</h1>
      <LinkPage
        documents={view.documents}
        authorizations={view.authorizations}
        offers={view.offers}
        empty={nothingAsked(view, portal)}
        footer={portal.footer}
        canClose={link.opportunityId !== null}
      />
    </main>
  );
}
