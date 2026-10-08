"use client";

import { usePathname } from "next/navigation";
import { AppLink } from "@/components/app-link";

// The link to the page being shown is marked as the current page. A link to a section holding the page is marked as current too.
function Sections({ label, links }: { label: string; links: { href: string; text: string; section?: string }[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="flex flex-wrap gap-4 text-sm">
      {links.map(({ href, text, section }) => (
        <AppLink
          key={href}
          href={href}
          aria-current={section ? (pathname.startsWith(`${section}/`) ? "true" : undefined) : pathname === href ? "page" : undefined}
        >
          {text}
        </AppLink>
      ))}
    </nav>
  );
}

// Links to a client's other pages. The dashboard is the breadcrumb's client link, so it is not repeated here.
export function ClientSections({ clientId }: { clientId: number }) {
  const base = `/clients/${clientId}`;
  return (
    <Sections
      label="Client pages"
      links={[
        { href: `${base}/contacts`, text: "Contacts" },
        { href: `${base}/pipelines`, text: "Pipelines" },
        { href: `${base}/settings/locations`, text: "Settings", section: `${base}/settings` },
      ]}
    />
  );
}

export function SettingsSections({ clientId }: { clientId: number }) {
  const base = `/clients/${clientId}/settings`;
  const links = ["Locations", "Fields", "Pipelines", "Tags", "GHL", "Sync"].map((text) => ({ href: `${base}/${text.toLowerCase()}`, text }));
  return <Sections label="Settings pages" links={links} />;
}
