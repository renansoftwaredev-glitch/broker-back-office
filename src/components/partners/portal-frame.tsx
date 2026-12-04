import { FilePenLine, House, List, Send, Wallet } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { BrandLogo } from "@/components/brand-logo";
import { buttonVariants } from "@/components/ui/button";
import type { Brand } from "@/lib/brand";

// The partner portal's frames (Task 94a; mockups mock-partner-sign-in and mock-partner-home; Task 94b adds the portal's three links and the
// public frame of the referral link and the owner's confirmation): plain HTML that works without JavaScript, the light theme (the (public)
// layout), the copy's logo or name (broker P0 Task 9: the pages pass getBrand()) and the program's name. No CRM navigation, no tool names.

export const PORTAL_BUTTON = buttonVariants({ size: "lg" }) + " min-h-11 w-full px-5 text-base";

const Logo = ({ brand, className }: { brand: Brand; className: string }) => <BrandLogo brand={brand} tone="light" className={className} />;

/** The sign-in pages: a centered 400 px column, the logo, then a card. */
export function SignInFrame({ brand, program, children }: { brand: Brand; program: string; children: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col justify-center px-4 py-10">
      <div className="mx-auto flex w-full max-w-[400px] flex-col gap-6">
        <Logo brand={brand} className="h-8 w-auto self-center" />
        <div className="card flex flex-col gap-5 p-6 [overflow-wrap:anywhere]">{children}</div>
        <p className="meta text-center">{`Not a partner yet? Ask your contact at ${program}.`}</p>
      </div>
    </main>
  );
}

/** The pages a business owner opens (a partner's referral link, the confirmation): the logo, then a 40 rem column. */
export function PublicFrame({ brand, children }: { brand: Brand; children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-[40rem] flex-col gap-6 px-4 py-10 [overflow-wrap:anywhere] md:py-14">
      <Logo brand={brand} className="h-8 w-auto self-center" />
      {children}
    </main>
  );
}

export type PortalPage = "home" | "refer" | "send" | "files" | "referrals" | "documents" | "earnings";
// [page, label, the label below 640 px (the five fit at 390 px: Task 94c review I1), path, icon]
const LINKS: [PortalPage, string, string, string, typeof House][] = [
  ["home", "Home", "Home", "", House],
  ["send", "Send a file", "Send", "/send", Send], // broker P1 Task 5: in place of Refer a business (the page stays for old links)
  ["referrals", "My referrals", "Referrals", "/referrals", List],
  ["documents", "Documents", "Documents", "/documents", FilePenLine], // Task 94c
  ["earnings", "Earnings", "Earnings", "/earnings", Wallet], // Task 94d: only for a partner who earns commission
];

/** A signed-in page: the header (logo, program, the person, Sign out), the portal's links, then the page. `earns`: show Earnings. */
export function PortalFrame({
  brand,
  code,
  current,
  program,
  person,
  earns = false,
  signOut,
  children,
}: {
  brand: Brand;
  code: string;
  current: PortalPage;
  program: string;
  person: string;
  earns?: boolean;
  signOut: { action: string; csrf: string };
  children: ReactNode;
}) {
  const links = LINKS.filter(([page]) => earns || page !== "earnings");
  return (
    <>
      <header className="flex h-14 items-center gap-4 border-b bg-card px-4 md:h-16 md:px-8">
        <Logo brand={brand} className="h-6 w-auto md:h-7" />
        <span className="hidden truncate border-l pl-4 font-heading text-base font-semibold md:block">{program}</span>
        <div className="ml-auto flex min-w-0 items-center gap-3">
          <span className="hidden truncate text-sm text-muted-foreground sm:block">{person}</span>
          <form method="post" action={signOut.action}>
            <input type="hidden" name="csrf" value={signOut.csrf} />
            <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" }) + " min-h-8"}>
              Sign out
            </button>
          </form>
        </div>
      </header>
      <nav aria-label="Partner portal" className="border-b bg-card px-1 sm:px-2 md:px-6">
        {/* below 640 px: equal columns, the icon over a short word, so every link and the current one show at 390 px */}
        <ul className={`grid ${links.length === 5 ? "grid-cols-5" : "grid-cols-4"} sm:flex sm:gap-1`}>
          {links.map(([page, label, short, path, Icon]) => (
            <li key={page} className="min-w-0">
              <Link
                href={`/partners/${code}${path}`}
                aria-current={page === current ? "page" : undefined}
                aria-label={label} // the full name on every width; the short word is part of it (WCAG 2.5.3)
                className="-mb-px flex h-14 flex-col items-center justify-center gap-1 border-b-2 border-transparent px-1 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground aria-[current=page]:border-brand aria-[current=page]:text-foreground sm:h-11 sm:flex-row sm:gap-2 sm:px-3 sm:text-sm"
              >
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                <span className="sm:hidden">{short}</span>
                <span className="hidden sm:inline">{label}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <main className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8 md:py-10 [overflow-wrap:anywhere]">{children}</main>
    </>
  );
}
