import { ChevronRight, Clock, Receipt, User } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BusinessBar } from "@/components/booking/business-bar";
import { groupView } from "@/lib/booking/server";
import { BOOKING_WORDS, isZone, minutesWords, priceWords } from "@/lib/booking/words";
import { formatPhone } from "@/lib/contacts/phone";

// /b/<client>/g/<group> (Task R5c-1, GHL row D7): one link for several calendars. The visitor picks one (its name, length, price and, for a
// personal calendar, the person's first name; a round robin calendar names nobody), then books it on its own page, which keeps the visitor's
// zone (?tz=). Read through booking_group_view (service role); an unknown, turned-off or empty group, or another business's, reads the same
// "not available" page as every link that books nothing. The page has no form: the booking, its per-IP count and its honeypot are the
// calendar page's. Its headers are the booking pages' (next.config.ts), embeddable as a calendar's page is.

export async function generateMetadata({ params }: PageProps<"/b/[client]/g/[group]">): Promise<Metadata> {
  const { client, group } = await params;
  const view = (await groupView(client, group)) ?? notFound();
  return { title: { absolute: `${view.name} · ${view.business}` }, description: `Book with ${view.business}.`, robots: { index: false, follow: false } };
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function GroupPage({ params, searchParams }: PageProps<"/b/[client]/g/[group]">) {
  const { client, group } = await params;
  const view = (await groupView(client, group)) ?? notFound();
  const zone = first((await searchParams).tz);
  const keep = isZone(zone) ? `?tz=${encodeURIComponent(zone)}` : "";
  return (
    <>
      <BusinessBar business={view.business} phone={view.phone} logoUrl={view.logoUrl} />
      <main className="mx-auto flex w-full max-w-[32rem] flex-1 flex-col gap-6 px-4 py-8 max-md:py-4">
        <section aria-labelledby="group-title" className="card flex min-w-0 flex-col gap-5 p-6 max-md:px-4 max-md:py-5">
          <div>
            <h1 id="group-title" className="font-heading text-[1.75rem] leading-[2.125rem] font-medium tracking-[-0.012em] [overflow-wrap:anywhere] max-md:text-2xl max-md:leading-[1.875rem]">
              {view.name}
            </h1>
            {view.description && <p className="mt-2.5 max-w-[60ch] text-muted-foreground">{view.description}</p>}
          </div>
          <h2 className="text-sm font-semibold">{BOOKING_WORDS.groupPick}</h2>
          <ul className="flex flex-col gap-3">
            {view.calendars.map((c) => {
              const facts = [
                { icon: Clock, text: minutesWords(c.durationMin) },
                ...(priceWords(c.priceCents) ? [{ icon: Receipt, text: priceWords(c.priceCents)! }] : []),
                ...(c.person ? [{ icon: User, text: `With ${c.person}` }] : []),
              ];
              return (
                <li key={c.slug}>
                  <Link
                    href={`/b/${client}/${c.slug}${keep}`}
                    className="flex min-h-11 items-center gap-3 rounded-lg border bg-card px-4 py-3.5 hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="font-semibold [overflow-wrap:anywhere]">{c.name}</span>
                      <span className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
                        {facts.map((f) => (
                          <span key={f.text} className="inline-flex items-center gap-1.5">
                            <f.icon aria-hidden="true" className="size-3.5" />
                            {f.text}
                          </span>
                        ))}
                      </span>
                      {c.description && <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{c.description}</span>}
                    </span>
                    <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
        <footer className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-[0.8125rem] text-muted-foreground">
          <span>{view.business}</span>
          {view.phone && <a href={`tel:${view.phone}`} className="underline underline-offset-[3px]">{formatPhone(view.phone)}</a>}
        </footer>
      </main>
    </>
  );
}
