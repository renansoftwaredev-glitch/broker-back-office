"use client";

import { usePathname } from "next/navigation";
import { AppLink } from "@/components/app-link";

// Links to a client's other pages. Contacts is the breadcrumb's client link, so it is not repeated here.
// The link to the page being shown is marked as the current page.
export function ClientSections({ clientId }: { clientId: number }) {
  const pathname = usePathname();
  const pipelines = `/clients/${clientId}/pipelines`;
  return (
    <nav aria-label="Client pages" className="flex gap-4 text-sm">
      <AppLink href={pipelines} aria-current={pathname === pipelines ? "page" : undefined}>Pipelines</AppLink>
    </nav>
  );
}
