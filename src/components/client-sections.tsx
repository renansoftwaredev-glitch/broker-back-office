"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { AppLink } from "@/components/app-link";

// "Clients / <client>". On the client's dashboard the last item is the current page.
export function ClientBreadcrumb({ clientId, name }: { clientId: number; name: string }) {
  const href = `/clients/${clientId}`;
  return (
    <nav aria-label="Breadcrumb" className="meta flex flex-wrap items-center gap-2">
      <AppLink href="/clients">Clients</AppLink>
      <span aria-hidden="true">/</span>
      <AppLink href={href} aria-current={usePathname() === href ? "page" : undefined} className="min-w-0 break-words">
        {name}
      </AppLink>
    </nav>
  );
}

// A row of tabs on a hairline, always one line: when the window is too narrow the row scrolls inside itself. The hairline is an inset
// shadow (the tab's brass underline is painted over it, and nothing hangs outside the row to be clipped), and a tab's focus outline is
// drawn inside the tab, so the row's own scrolling cannot cut it off. The link to the page being shown is marked as the current page.
// Access, Billing and Plan are the last tabs, for owners and admins only (`billing`), with Authorizations and the Vault log between Access
// and Billing on funding and credit-repair clients (`authorizations`, ruling FR7; the vault access log, Task 36), and Fees on funding clients
// (`fees`, the default client fee, FR59). Registrations follows Sync on those clients for everyone who reaches them (`registrations`, ruling FR7),
// and Connections and Closed days follow for every member (engine Task 15, EF21: staff read them; owners and admins change them). Payments
// (the default payment provider, engine Task 24) follows Access and Authorizations, for owners and admins only (EN16).
export function SettingsSections({
  clientId,
  billing,
  authorizations,
  registrations,
  fees,
}: {
  clientId: number;
  billing: boolean;
  authorizations: boolean;
  registrations: boolean;
  fees: boolean;
}) {
  const pathname = usePathname();
  const base = `/clients/${clientId}/settings`;
  return (
    <nav aria-label="Settings pages" className="flex flex-nowrap gap-x-5 overflow-x-auto text-sm shadow-[inset_0_-1px_0_var(--border)]">
      {[
        ...["Locations", "Fields", "Pipelines", "Tags", "GHL", "Sync"],
        ...(registrations ? ["Registrations"] : []),
        "Connections",
        "Closed days",
        ...(billing ? ["Access", ...(authorizations ? ["Authorizations", "Vault log"] : []), "Payments", ...(fees ? ["Fees"] : []), "Billing", "Plan"] : []),
      ].map((text) => {
        const href = `${base}/${text.toLowerCase().replace(" ", "-")}`;
        return (
          <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined} className="tab-link shrink-0 rounded-sm whitespace-nowrap focus-visible:-outline-offset-2 aria-[current=page]:font-medium">
            {text}
          </Link>
        );
      })}
    </nav>
  );
}
