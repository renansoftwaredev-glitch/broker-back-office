import { ChevronLeft, ChevronRight, CircleCheck, Inbox, Search, Send } from "lucide-react";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PortalFrame } from "@/components/partners/portal-frame";
import { ReferralWord } from "@/components/partners/referral-word";
import { control } from "@/components/text-field";
import { buttonVariants } from "@/components/ui/button";
import { plural } from "@/lib/format";
import { partnerPath, SEARCH_COOKIE } from "@/lib/partners/auth";
import { searchReferrals } from "@/lib/partners/referral-actions";
import { cookieToken, programByCode, readSession, signInPath } from "@/lib/partners/portal";
import { partnerReferrals } from "@/lib/partners/referrals";
import { getBrand } from "@/lib/brand";

export const metadata: Metadata = { title: "My referrals", robots: { index: false, follow: false } };

const PAGE = 25;
const day = (iso: string, timeZone: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone }).format(new Date(iso));

// "My referrals" (Task 94b; spec §9.4, §9.7; mockup mock-partner-referrals): the signed-in partner's own referrals, newest first, 25 a page,
// with a search by name or business (posted and kept in a cookie, never in the address: Task 92-7, C38). Each shows one of five words; never a stage name, an amount, a fee or a rate. The list comes from
// partner_referrals_list, which filters by the session's own partner in SQL (nothing in the address can widen it).
export default async function ReferralsPage({ params, searchParams }: PageProps<"/partners/[code]/referrals">) {
  const { code } = await params;
  const query = await searchParams;
  const program = (await programByCode(code)) ?? notFound();
  const session = await readSession(code);
  if (!session) redirect(signInPath(code));
  const search = ((await cookies()).get(SEARCH_COOKIE)?.value ?? "").trim().slice(0, 100);
  const page = Math.min(Math.max(Number.parseInt(typeof query.page === "string" ? query.page : "1", 10) || 1, 1), 1000);
  const list = await partnerReferrals(code, await cookieToken(), { search, limit: PAGE, offset: (page - 1) * PAGE });
  if (!list) redirect(signInPath(code));
  const pages = Math.max(Math.ceil(list.total / PAGE), 1);
  const href = (p: number) => partnerPath(code, `/referrals?page=${p}`);

  return (
    <PortalFrame brand={await getBrand()} code={code} current="referrals" program={program.name} person={session.person} earns={session.earns} signOut={{ action: partnerPath(code, "/sign-out"), csrf: session.csrf }}>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex max-w-[62ch] flex-col gap-1">
          <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">My referrals</h1>
          <p className="text-[0.9375rem] leading-6 text-muted-foreground">Every business you referred and where it stands. This updates as we work on each one.</p>
        </div>
        <Link href={partnerPath(code, "/send")} className={buttonVariants() + " min-h-10"}>
          <Send aria-hidden="true" />
          Send a file
        </Link>
      </div>
      {query.sent === "1" && (
        <p role="status" className="mt-5 flex items-start gap-2 rounded-lg bg-success-soft px-4 py-3 text-sm text-success">
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {"Referral sent. If we need the owner to confirm, we'll email them."}
        </p>
      )}
      <form action={searchReferrals.bind(null, code)} role="search" className="mt-6 flex max-w-xl gap-2">
        <label htmlFor="q" className="sr-only">
          Search by name or business
        </label>
        <input id="q" name="q" type="search" defaultValue={search} maxLength={100} placeholder="Search by name or business" className={`h-10 min-w-0 flex-1 ${control} text-base`} />
        <button type="submit" className={buttonVariants({ variant: "outline" }) + " min-h-10"}>
          <Search aria-hidden="true" />
          Search
        </button>
      </form>
      <section aria-labelledby="list-heading" className="card mt-4">
        <h2 id="list-heading" className="sr-only">
          Referrals
        </h2>
        {list.rows.length === 0 ? (
          <div className="flex flex-col items-start gap-2 px-5 py-10 md:px-8">
            <span className="mb-2 flex size-11 items-center justify-center rounded-lg bg-brand-soft text-brand">
              <Inbox aria-hidden="true" className="size-5" />
            </span>
            <p className="text-base font-semibold">{search ? "No referrals match that search" : "No referrals yet"}</p>
            <p className="max-w-[52ch] text-muted-foreground">
              {search ? "Try part of the owner's name or the business name." : "Each business you refer will be listed here with where it stands."}
            </p>
          </div>
        ) : (
          <>
            <table className="data-table hidden md:table">
              <caption className="sr-only">{`Referrals, page ${page} of ${pages}`}</caption>
              <thead>
                <tr>
                  {["Date", "Business", "Owner", "Status"].map((h) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.rows.map((r, i) => (
                  <tr key={i}>
                    <td className="whitespace-nowrap text-muted-foreground tabular-nums">{day(r.date, program.timezone)}</td>
                    <th scope="row" className="font-medium">
                      <Link href={partnerPath(code, `/files/${r.id}`)} className="underline underline-offset-4 hover:no-underline">
                        {r.business}
                      </Link>
                    </th>
                    <td>{r.owner}</td>
                    <td>
                      <ReferralWord word={r.word} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul aria-label="Referrals" className="divide-y md:hidden">
              {list.rows.map((r, i) => (
                <li key={i} className="flex flex-col gap-1 px-4 py-3">
                  <Link href={partnerPath(code, `/files/${r.id}`)} className="font-medium underline underline-offset-4 hover:no-underline">{r.business}</Link>
                  <span className="meta">{`${r.owner} · ${day(r.date, program.timezone)}`}</span>
                  <span>
                    <ReferralWord word={r.word} />
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 md:px-5">
          <span className="meta tabular-nums">{plural(list.total, "referral")}</span>
          <span className="flex gap-2">
            {page > 1 ? (
              <Link href={href(page - 1)} className={buttonVariants({ variant: "outline", size: "sm" }) + " min-h-8"}>
                <ChevronLeft aria-hidden="true" />
                Newer
              </Link>
            ) : null}
            {page < pages ? (
              <Link href={href(page + 1)} className={buttonVariants({ variant: "outline", size: "sm" }) + " min-h-8"}>
                Older
                <ChevronRight aria-hidden="true" />
              </Link>
            ) : null}
          </span>
        </nav>
      </section>
    </PortalFrame>
  );
}
