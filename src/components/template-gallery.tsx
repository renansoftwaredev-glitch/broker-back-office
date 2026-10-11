"use client";

import { ChevronRight, LayoutTemplate } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { AppLink } from "@/components/app-link";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { addTemplate } from "@/lib/actions/workflows";

// The template gallery (engine Task 80): a card per template, under its category ("For every business", then each pack by name), with
// when it starts, how many steps it has, what it needs for this client, a preview of its steps in sentences, and "Add to this client". A
// template the client has says "Added" with a link to it; one whose workflow is in Deleted says so, links there (owners and admins restore
// it) and offers a copy. Any member adds one (EN81): it lands off, as a draft, for review.

const UNREACHABLE = "Could not reach the server. Check your connection and try again.";

/** Where the client stands with a template: not added, added (its workflow), or its workflow is in Deleted (it keeps its key for 90 days). */
export type CardState = { kind: "new" } | { kind: "added"; id: number } | { kind: "deleted" };

export type GalleryCard = {
  key: string;
  name: string;
  starts: string; // "a new lead arrives", or several joined by ", or "
  steps: string[]; // the preview, one sentence each
  count: number; // every step, those inside branches and timeout paths too
  needs: string[]; // for this client: connections, business values, pipelines and fields it lacks
  state: CardState;
};

export function TemplateGallery({ clientId, groups, filtered }: { clientId: number; groups: { category: string; cards: GalleryCard[] }[]; filtered: boolean }) {
  if (groups.length === 0) {
    return filtered ? (
      <p className="meta">No templates match. Change the search or the category above.</p>
    ) : (
      <EmptyState icon={LayoutTemplate} title="No templates yet">
        The packs have no workflow templates to add yet.
      </EmptyState>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-8">
      {groups.map(({ category, cards }) => (
        <Category key={category} clientId={clientId} category={category} cards={cards} />
      ))}
    </div>
  );
}

function Category({ clientId, category, cards }: { clientId: number; category: string; cards: GalleryCard[] }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-3">
      <h2 id={headingId} className="section-title [overflow-wrap:anywhere]">{category}</h2>
      <ul className="grid min-w-0 gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {cards.map((card) => (
          <TemplateCard key={card.key} clientId={clientId} card={card} />
        ))}
      </ul>
    </section>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function TemplateCard({ clientId, card }: { clientId: number; card: GalleryCard }) {
  const needsId = useId();
  return (
    <li className="card flex min-w-0 flex-col gap-3 p-5">
      <h3 className="section-title [overflow-wrap:anywhere]">{card.name}</h3>
      <div className="flex flex-col gap-1">
        <p className="text-sm [overflow-wrap:anywhere]">Starts when {card.starts}.</p>
        <p className="meta">{plural(card.count, "step", "steps")}</p>
      </div>
      <div className="flex flex-col gap-1 text-sm">
        <p id={needsId} className="font-medium">Needs for this client</p>
        {card.needs.length ? (
          <ul aria-labelledby={needsId} className="flex list-disc flex-col gap-1 pl-4 [overflow-wrap:anywhere]">
            {card.needs.map((need) => <li key={need}>{need}</li>)}
          </ul>
        ) : (
          <p>Nothing to set up first.</p>
        )}
      </div>
      <details className="group text-sm">
        <summary className="flex min-h-7 w-fit cursor-pointer list-none items-center gap-1 rounded-sm font-medium [&::-webkit-details-marker]:hidden">
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 group-open:rotate-90" />
          Preview<span className="sr-only"> of {card.name}</span>
        </summary>
        <ul aria-label={`Steps of ${card.name}`} className="mt-2 flex list-disc flex-col gap-1 pl-4 [overflow-wrap:anywhere]">
          {card.steps.map((step, i) => <li key={i}>{step}</li>)}
        </ul>
      </details>
      <div className="mt-auto pt-1">
        <CardAction clientId={clientId} card={card} />
      </div>
    </li>
  );
}

// Add (or Add a copy) in one click, as a form sent by POST. A refusal is said on the card, in its live region, and focus stays on the
// button (it stays focusable while it works). Once added, the card says so with a link to the new workflow, and focus moves to that sentence.
function CardAction({ clientId, card }: { clientId: number; card: GalleryCard }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [added, setAdded] = useState<{ id: number; name: string } | null>(null);
  const done = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (added) done.current?.focus();
  }, [added]);

  async function add() {
    setBusy(true);
    setRefusal(null);
    const result = await addTemplate({ client_id: clientId, template_key: card.key }).catch(() => ({ ok: false as const, error: UNREACHABLE }));
    setBusy(false);
    if (!result.ok) return setRefusal(`${card.name} was not added: ${result.error}`);
    setAdded(result.data);
    router.refresh(); // the card reads Added from here on
  }

  const shown = added ?? (card.state.kind === "added" ? { id: card.state.id, name: card.name } : null);
  const button = (label: string) => (
    <form
      method="post"
      onSubmit={(event) => {
        event.preventDefault();
        void add();
      }}
    >
      <Button type="submit" variant={label === "Add a copy" ? "outline" : "default"} focusableWhenDisabled disabled={busy}>
        {label}
        <span className="sr-only"> ({card.name})</span>
      </Button>
    </form>
  );

  return (
    <div className="flex flex-col gap-2 text-sm">
      {card.state.kind === "deleted" && !added ? (
        <div className="flex flex-col items-start gap-2">
          <p className="font-medium">In Deleted</p>
          <p className="meta">This client&apos;s workflow from this template was deleted. An owner or admin can restore it from Deleted.</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <AppLink href={`/clients/${clientId}/workflows?status=deleted`}>
              See it in Deleted<span className="sr-only"> ({card.name})</span>
            </AppLink>
            {button("Add a copy")}
          </div>
        </div>
      ) : shown ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <p className="font-medium">Added</p>
          <AppLink href={`/clients/${clientId}/workflows/${shown.id}`} className="[overflow-wrap:anywhere]">
            Open {shown.name}
          </AppLink>
        </div>
      ) : (
        button("Add to this client")
      )}
      {/* always in the page, so what lands in it is announced */}
      <div aria-live="polite" className="[overflow-wrap:anywhere]">
        {added ? (
          <p ref={done} tabIndex={-1} className="rounded-sm">
            Added {added.name}. It is off, as a draft: read it, then an owner or admin publishes it and turns it on.
          </p>
        ) : refusal ? (
          <p className="text-destructive">{refusal}</p>
        ) : null}
      </div>
    </div>
  );
}
