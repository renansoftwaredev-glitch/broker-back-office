"use client";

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

// The link to the page being shown is marked as the current page.
export function SettingsSections({ clientId }: { clientId: number }) {
  const pathname = usePathname();
  const base = `/clients/${clientId}/settings`;
  return (
    <nav aria-label="Settings pages" className="flex flex-wrap gap-4 text-sm">
      {["Locations", "Fields", "Pipelines", "Tags", "GHL", "Sync"].map((text) => {
        const href = `${base}/${text.toLowerCase()}`;
        return (
          <AppLink key={href} href={href} aria-current={pathname === href ? "page" : undefined}>
            {text}
          </AppLink>
        );
      })}
    </nav>
  );
}
