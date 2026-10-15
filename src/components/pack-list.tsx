"use client";

import { Check, ChevronRight, CircleCheck, Search, Workflow } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { PackTile } from "@/components/pack-icon";
import { Chip } from "@/components/ui/chip";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "cn";

/** One pack on the Industry packs page (Task 98-1a): what it helps with, its counts, and how many of the viewer's clients use it. */
export type PackItem = {
  key: string;
  version: number;
  name: string;
  group: "industry" | "base" | "internal";
  helps: { title: string; full: string }[]; // the need without and with its bracketed words
  workflows: number;
  pipelines: number;
  fields: number;
  clients: number;
  canUse: boolean; // owners and admins, never an internal pack
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const setupHref = (p: PackItem) => `/packs/${p.key}/${p.version}`;
const newClientHref = (p: PackItem) => `/clients/new?pack=${encodeURIComponent(p.key)}`;

// The list, searched as you type (names and what each pack helps with). Industries are cards; the general starting points are compact rows;
// Trifecta's own packs sit closed at the bottom (open while a search matches one). The search never leaves the page: no address, no request.
export function PackList({ packs, internalNote }: { packs: PackItem[]; internalNote: string }) {
  const [query, setQuery] = useState("");
  const searchId = useId();
  const words = query.trim().toLowerCase();
  const shown = words ? packs.filter((p) => [p.name, ...p.helps.map((h) => h.full)].some((text) => text.toLowerCase().includes(words))) : packs;
  const industries = shown.filter((p) => p.group === "industry");
  const bases = shown.filter((p) => p.group === "base");
  const internal = shown.filter((p) => p.group === "internal");
  const everyIndustry = packs.filter((p) => p.group === "industry").length;

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="industries-heading" className="section-title">
          Industries <span className="font-sans text-sm font-medium text-muted-foreground">{words ? `${industries.length} of ${everyIndustry}` : everyIndustry}</span>
        </h2>
        <div className="relative w-full md:w-80">
          <label htmlFor={searchId} className="sr-only">Search packs</label>
          <Search aria-hidden="true" className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
          <input
            id={searchId}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search packs, like “roof” or “law”"
            autoComplete="off"
            className="h-9 w-full rounded-md border border-input bg-card pr-3 pl-9 text-sm placeholder:text-muted-foreground"
          />
        </div>
      </div>
      <p role="status" className={cn("meta -mt-4", !words && "sr-only")}>
        {/* the no-match sentence too, so a screen reader hears it (review M-4) */}
        {!words ? "" : shown.length > 0 ? `${plural(shown.length, "pack")} ${shown.length === 1 ? "matches" : "match"} “${query.trim()}”.` : `No pack matches “${query.trim()}”.`}
      </p>
      {shown.length === 0 && (
        <div className="card flex flex-col items-center gap-2 px-6 py-10 text-center">
          <p className="font-medium">Pick a general starting point when no industry fits.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => setQuery("")}>Clear the search</Button>
        </div>
      )}
      {industries.length > 0 && (
        <section aria-labelledby="industries-heading" className="-mt-3">
          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {industries.map((pack) => <PackCard key={pack.key} pack={pack} />)}
          </ul>
        </section>
      )}
      {bases.length > 0 && (
        <section aria-labelledby="bases-heading" className="flex flex-col gap-3">
          <div>
            <h2 id="bases-heading" className="section-title">General starting points</h2>
            <p className="meta">Pick one when no industry above fits. Each is the base an industry pack is built on.</p>
          </div>
          <ul className="card divide-y overflow-hidden">
            {bases.map((pack) => <PackRow key={pack.key} pack={pack} />)}
          </ul>
        </section>
      )}
      {internal.length > 0 && (
        // open while a search matches one, so a match is never hidden in a closed row
        <details className="group" open={words ? true : undefined} key={words ? "searching" : "all"}>
          <summary className="flex min-h-11 w-fit cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 rounded-md text-sm [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none" />
            <span className="font-medium">Trifecta only ({internal.length})</span>
            <span className="text-muted-foreground">
              {internal.map((p) => p.name).join(", ")}: {internalNote.charAt(0).toLowerCase() + internalNote.slice(1)}
            </span>
          </summary>
          <ul className="card mt-2 divide-y overflow-hidden">
            {internal.map((pack) => <PackRow key={pack.key} pack={pack} />)}
          </ul>
        </details>
      )}
    </div>
  );
}

// "10 ready-made workflows · 5 pipelines · 19 fields"
function Counts({ pack, short = false }: { pack: PackItem; short?: boolean }) {
  const parts = [
    plural(pack.workflows, short ? "workflow" : "ready-made workflow"),
    plural(pack.pipelines, "pipeline"),
    ...(short ? [] : [plural(pack.fields, "field")]),
  ];
  return (
    <>
      {parts.map((part, i) => {
        const [n, ...words] = part.split(" ");
        return (
          <span key={part} className="whitespace-nowrap">
            {i > 0 && <span aria-hidden="true">{"· "}</span>}
            <b className="font-semibold text-foreground">{n}</b> {words.join(" ")}
          </span>
        );
      })}
    </>
  );
}

// An industry: the card is the link to its page (the name's link stretches over it); "Use for a new client" sits above that link.
function PackCard({ pack }: { pack: PackItem }) {
  return (
    <li className="card relative flex min-w-0 flex-col gap-3 p-5 transition-shadow hover:shadow-md motion-reduce:transition-none">
      <div className="flex items-start justify-between gap-2">
        <PackTile packKey={pack.key} />
        {pack.clients > 0 && (
          <Chip tone="success">
            <CircleCheck aria-hidden="true" />
            In use · {plural(pack.clients, "client")}
          </Chip>
        )}
      </div>
      <h3 className="section-title">
        <Link href={setupHref(pack)} className="rounded-sm after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring">
          {pack.name}
        </Link>
      </h3>
      {pack.helps.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="meta">Helps with</p>
          <ul className="flex flex-col gap-1 text-sm">
            {pack.helps.slice(0, 3).map((help) => (
              <li key={help.full} className="flex items-start gap-2">
                <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
                <span className="min-w-0">{help.full}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-auto flex flex-col gap-3 border-t pt-3">
        <p className="meta flex items-center gap-1.5">
          <Workflow aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="flex flex-wrap gap-x-1"><Counts pack={pack} /></span>
        </p>
        {pack.canUse && (
          <Link href={newClientHref(pack)} aria-label={`Use for a new client: ${pack.name}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "relative z-10 w-fit")}>
            Use for a new client
          </Link>
        )}
      </div>
    </li>
  );
}

// A starting point or a Trifecta-only pack: one row, the whole row a link to its page.
function PackRow({ pack }: { pack: PackItem }) {
  return (
    <li className="relative grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-x-3.5 px-4 py-3.5 hover:bg-surface-2 md:grid-cols-[2.25rem_minmax(0,1fr)_auto_auto] md:px-5">
      <PackTile packKey={pack.key} quiet />
      <span className="flex min-w-0 flex-col gap-0.5">
        <Link href={setupHref(pack)} className="w-fit rounded-sm text-[0.9375rem] font-semibold after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset">
          {pack.name}
        </Link>
        <span className="meta">{pack.helps.slice(0, 2).map((h) => h.title).join(" · ")}</span>
      </span>
      <span className="meta flex gap-x-1 max-md:hidden"><Counts pack={pack} short /></span>
      {pack.canUse ? (
        <Link href={newClientHref(pack)} aria-label={`Use ${pack.name} for a new client`} className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "relative z-10")}>
          Use
        </Link>
      ) : (
        <span />
      )}
    </li>
  );
}
