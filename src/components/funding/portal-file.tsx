import { Mail, MapPin, Phone } from "lucide-react";
import { cn } from "cn";
import { Node } from "@/components/funding/deal/node";
import { buttonVariants } from "@/components/ui/button";
import { formatPhone } from "@/lib/contacts/phone";
import { LINK_COPY } from "@/lib/funding/link-copy";
import type { ClientStopState, ClientStopView, SignedCard } from "@/lib/funding/portal";

// The client's funding file, its top and What you signed (Task F1-5b, funding spec §13.2, §17.3, §17.7, look C): the business line (the
// page's heading), the large sentence with its line and the specialist card beside it, then the client's route as five stops in a row (a
// list down the page on a phone and at 200% text). Server-rendered; the page hands them to LinkPage, which owns the parts a client changes.

const STATE_WORDS: Record<ClientStopState, string> = { done: "done", current: "you are here", later: "not yet", closed: "closed" };
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join("");

export type Specialist = { name: string | null; phone: string | null; email: string | null; hours: string | null };

// The deal owner, "Your funding specialist", the broker's phone and email, the client's business hours (§13.2 item 2, §17.6 R7). Each
// action is a full-width 44 px link on a phone, where the card sits under the sentence (§17.3).
function SpecialistCard({ specialist: s }: { specialist: Specialist }) {
  if (!s.name && !s.phone && !s.email) return null;
  const link = cn(buttonVariants({ variant: "outline" }), "h-auto min-h-9 w-full justify-start py-2 text-left whitespace-normal max-md:min-h-11 [overflow-wrap:anywhere]");
  return (
    <section aria-labelledby="file-specialist" className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-5 shadow-sm">
      {s.name && (
        <div className="flex items-center gap-3.5">
          <span aria-hidden="true" className="flex size-13 shrink-0 items-center justify-center rounded-full bg-primary font-heading text-xl font-semibold text-sidebar-primary">
            {initials(s.name)}
          </span>
          <p className="flex min-w-0 flex-col">
            <span id="file-specialist" className="font-heading text-xl leading-7 font-semibold [overflow-wrap:anywhere]">
              {s.name}
            </span>
            <span className="meta">{LINK_COPY.specialist}</span>
          </p>
        </div>
      )}
      {!s.name && (
        <p id="file-specialist" className="font-heading text-lg font-semibold">
          {LINK_COPY.specialist}
        </p>
      )}
      <div className="flex flex-col gap-2">
        {s.phone && (
          <a href={`tel:${s.phone}`} className={link}>
            <Phone aria-hidden="true" className="size-4 shrink-0" />
            <span className="tabular-nums">{formatPhone(s.phone)}</span>
          </a>
        )}
        {s.email && (
          <a href={`mailto:${s.email}`} className={link}>
            <Mail aria-hidden="true" className="size-4 shrink-0" />
            <span className="min-w-0">{s.email}</span>
          </a>
        )}
      </div>
      {s.hours && <p className="meta">{s.hours}</p>}
    </section>
  );
}

// The client's five stops (§17.0, §17.7): an ordered list, each stop's state in words for a screen reader ("Stop 4 of 5, Offers, you are
// here."), You are here in words on the current one, a tick on a done one, a dashed ring ahead; no passed state (EN673). A lost file
// greys the route and marks no stop. Five across from the md breakpoint, with a line between the stops; a list down the page below it.
function ClientRoute({ stops, current }: { stops: ClientStopView[]; current: number | null }) {
  return (
    <ol
      aria-label={current === null ? "Your file: closed" : `Your file, step ${current + 1} of 5`}
      className="mt-10 grid grid-cols-1 border-t pt-8 md:grid-cols-5 max-md:mt-6 max-md:pt-6"
    >
      {stops.map((stop, i) => {
        const last = i === stops.length - 1;
        return (
          <li
            key={stop.name}
            aria-current={i === current ? "step" : undefined}
            className={cn(
              "relative grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 pb-5 md:flex md:flex-col md:gap-0.5 md:pr-4 md:pb-0",
              // the line to the next stop: down on a phone, across from md
              !last &&
                "before:absolute before:top-8 before:bottom-0 before:left-[calc(1rem-1px)] before:w-0.5 before:bg-border md:before:top-[1.3125rem] md:before:right-0 md:before:bottom-auto md:before:left-11 md:before:h-0.5 md:before:w-auto",
              !last && stop.state === "done" && "before:bg-success",
            )}
          >
            <span className="row-span-3 md:mb-3">
              <Node n={i + 1} state={stop.state} />
            </span>
            {/* a funded file's last stop is done and still where the client is */}
            <span className="sr-only">{`Stop ${i + 1} of 5, ${stop.name}, ${STATE_WORDS[stop.state]}${i === current && stop.state !== "current" ? `, ${STATE_WORDS.current}` : ""}.`}</span>
            <span aria-hidden="true" className={cn("text-[1.0625rem] leading-6 font-semibold", stop.state === "current" && "text-brand-strong", stop.state === "closed" && "text-muted-foreground")}>
              {stop.name}
            </span>
            {stop.line && <span className="text-[0.9375rem] leading-[1.375rem] text-muted-foreground">{stop.line}</span>}
            {i === current && (
              <span
                aria-hidden="true"
                className="mt-1.5 inline-flex w-fit items-center gap-1 rounded-full bg-brand-soft px-2 text-xs leading-6 font-semibold text-brand-strong [&_svg]:size-3.5"
              >
                <MapPin />
                {LINK_COPY.youAreHere}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** The top of the file view: the business line (h1), the sentence (h2) and its line, the specialist card, then the client's route. */
export function FileHero({
  company,
  title,
  lead,
  stops,
  current,
  specialist,
}: {
  company: string | null;
  title: string;
  lead: string | null;
  stops: ClientStopView[];
  current: number | null;
  specialist: Specialist;
}) {
  return (
    <div className="flex flex-col">
      <div className="grid grid-cols-1 items-start gap-x-16 gap-y-6 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0">
          <h1 className="meta">{company ? LINK_COPY.fileHeadingOf.replace("{business}", () => company) : LINK_COPY.fileHeading}</h1>
          <h2 className="mt-1 font-heading text-[3.75rem] leading-[4rem] font-medium tracking-[-0.035em] text-balance max-md:text-[2.375rem] max-md:leading-[2.75rem]">
            {title}
          </h2>
          {lead && <p className="mt-4 max-w-[40rem] text-lg leading-7 text-muted-foreground max-md:mt-2.5 max-md:text-base max-md:leading-6">{lead}</p>}
        </div>
        <SpecialistCard specialist={specialist} />
      </div>
      <ClientRoute stops={stops} current={current} />
    </div>
  );
}

/**
 * What you signed (§13.2): one card per permission and the application, each with its date, and View, which shows the exact text agreed
 * and its version, never a stored file (the application's: the lines kept at sign, C441). No card says a permission is in force; one that
 * stopped says "Stopped on {date}" and loses the agreed card's green rule (C440: words and shape, not colour alone).
 */
export function WhatYouSigned({ cards }: { cards: SignedCard[] }) {
  if (cards.length === 0) return null;
  return (
    <section aria-labelledby="file-signed" className="flex flex-col gap-5">
      <h2 id="file-signed" tabIndex={-1} className="font-heading text-2xl leading-8 font-medium outline-none">
        {LINK_COPY.signedTitle}
      </h2>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((card) => (
          <li key={card.key} className={cn("flex min-w-0 flex-col gap-1 rounded-b-lg border-t-2 bg-card p-4 text-sm shadow-xs", card.stopped ? "border-dashed border-muted-foreground" : "border-success")}>
            <p className="font-semibold [overflow-wrap:anywhere]">{card.title}</p>
            <p className="meta">{card.date}</p>
            {card.stopped && <p className="font-medium">{card.stopped}</p>}
            {card.text && (
              <details className="group mt-1">
                <summary className="inline-flex min-h-6 w-fit cursor-pointer list-none items-center font-medium underline underline-offset-4 max-md:min-h-11 [&::-webkit-details-marker]:hidden">
                  {LINK_COPY.view}
                  <span className="sr-only">{`: ${card.title}`}</span>
                </summary>
                <div className="mt-2 flex flex-col gap-2 border-t pt-2">
                  <p className="whitespace-pre-line [overflow-wrap:anywhere]">{card.text.body}</p>
                  {card.text.scope && card.text.scope.details.length > 0 && (
                    <dl className="flex flex-col gap-1">
                      {card.text.scope.details.map((line) => (
                        <div key={line.label}>
                          <dt className="text-muted-foreground">{line.label}</dt>
                          <dd className="font-medium [overflow-wrap:anywhere]">{line.value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {card.text.version !== null && <p className="meta">{LINK_COPY.textVersion.replace("{version}", String(card.text.version))}</p>}
                </div>
              </details>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
