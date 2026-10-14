"use client";

import { Check, CircleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { AppLink } from "@/components/app-link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { StepIcon, TriggerIcon } from "@/components/workflow-icons";
import { addTemplate } from "@/lib/actions/workflows";
import { GOALS, type Goal } from "@/lib/automation/goals";
import type { ReadyMade } from "@/lib/automation/load";
import { formatCount } from "@/lib/format";

// The start page's ready-made workflows (engine Task 80's gallery, laid out again by goal in Task 95c, direction §2.2): the client's pack's
// templates as cards, filtered by goal. Each card has a step strip, a chip (Added · On or Off, Ready to use, or what is left to set up), the result as
// its title, a sentence led by its "When …" part, a preview of its steps in sentences, and Use this, which adds it switched off, as a draft
// (any member, EN81), and opens it. A template the client has says Added (On or Off) and opens it; one whose workflow is in Deleted says so, links
// there (owners and admins restore it) and offers a copy. Other packs' templates sit under their own disclosure.

const UNREACHABLE = "Could not reach the server. Check your connection and try again.";
const STRIP_MAX = 5; // step icons on a card's strip; more are counted ("+3")

// Task 97: `folder` is where "Use this" saves the workflow (null: no folder).
export function TemplateGallery({ clientId, heading, own, other, folder = null }: { clientId: number; heading: string; own: ReadyMade[]; other: ReadyMade[]; folder?: number | null }) {
  const headingId = useId();
  const [goal, setGoal] = useState<Goal | null>(null);
  const goals = GOALS.filter((g) => [...own, ...other].some((card) => card.goal === g));
  const shown = (cards: ReadyMade[]) => (goal ? cards.filter((card) => card.goal === goal) : cards);
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-4">
      <h2 id={headingId} className="section-title [overflow-wrap:anywhere]">{heading}</h2>
      {goals.length > 1 && (
        <div role="group" aria-label="Show by goal" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:overflow-visible md:px-0">
          {[null, ...goals].map((g) => (
            <button
              key={g ?? "all"}
              type="button"
              aria-pressed={goal === g}
              onClick={() => setGoal(g)}
              className="h-8 shrink-0 rounded-full border bg-card px-3.5 text-[0.8125rem] font-medium transition-colors hover:bg-accent aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
            >
              {g ?? "All"}
            </button>
          ))}
        </div>
      )}
      {shown(own).length ? (
        <Cards clientId={clientId} cards={shown(own)} folder={folder} />
      ) : (
        <p className="meta">No ready-made workflow matches. Build your own from what starts it.</p>
      )}
      {shown(other).length > 0 && (
        <details className="group flex flex-col gap-3">
          <summary className="flex min-h-8 w-fit cursor-pointer items-center gap-1 rounded-sm font-medium">
            From other industries ({formatCount(shown(other).length)})
          </summary>
          <div className="mt-3">
            <Cards clientId={clientId} cards={shown(other)} folder={folder} />
          </div>
        </details>
      )}
    </section>
  );
}

function Cards({ clientId, cards, folder }: { clientId: number; cards: ReadyMade[]; folder: number | null }) {
  return (
    <ul className="grid min-w-0 gap-4 md:grid-cols-2">
      {cards.map((card) => <GoalCard key={card.key} clientId={clientId} card={card} folder={folder} />)}
    </ul>
  );
}

// The trigger in brass, then each top-level step's icon on a thin line: the shape of the workflow at a glance (the sentence says it in words).
function StepStrip({ card }: { card: ReadyMade }) {
  const extra = card.strip.length - STRIP_MAX;
  return (
    <div aria-hidden="true" className="flex min-w-0 items-center">
      <span className="flex size-[1.625rem] shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand-strong">
        <TriggerIcon kind={card.trigger} className="size-3.5" />
      </span>
      {card.strip.slice(0, STRIP_MAX).map((token, i) => (
        <span key={i} className="flex items-center">
          <span className="h-px w-2.5 bg-flow-line" />
          <span className="flex size-[1.625rem] shrink-0 items-center justify-center rounded-md bg-secondary text-primary">
            <StepIcon token={token} className="size-3.5" />
          </span>
        </span>
      ))}
      {extra > 0 && <span className="ml-1.5 text-xs text-muted-foreground">+{extra}</span>}
    </div>
  );
}

function StateChip({ card }: { card: ReadyMade }) {
  // added, and whether its workflow is on: "In use" for one that is off was not true (95-1 review M2)
  if (card.state.kind === "added")
    return (
      <Chip tone={card.state.enabled ? "success" : "neutral"}>
        <Check aria-hidden="true" />
        Added · {card.state.enabled ? "On" : "Off"}
      </Chip>
    );
  if (card.state.kind === "deleted") return <Chip tone="neutral">In Deleted</Chip>;
  if (card.needs.length)
    return (
      <Chip tone="warning">
        <CircleAlert aria-hidden="true" />
        {formatCount(card.needs.length)} to set up
      </Chip>
    );
  return <Chip tone="success">Ready to use</Chip>;
}

// Use this (or Add a copy) in one click, as a form sent by POST: it lands switched off, as a draft, and opens with "Added as a draft". A
// refusal is said on the card, in its live region, and focus stays on the button (it stays focusable while it works).
function GoalCard({ clientId, card, folder }: { clientId: number; card: ReadyMade; folder: number | null }) {
  const router = useRouter();
  const ids = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  async function add() {
    setBusy(true);
    setRefusal(null);
    const result = await addTemplate({ client_id: clientId, template_key: card.key, folder_id: folder }).catch(() => ({ ok: false as const, error: UNREACHABLE }));
    if (result.ok) return router.push(`/clients/${clientId}/workflows/${result.data.id}?added=1`); // leaving: the card stays busy
    setBusy(false);
    setRefusal(`${card.title} was not added: ${result.error}`);
  }

  const use = (label: string) => (
    <form
      method="post"
      onSubmit={(event) => {
        event.preventDefault();
        void add();
      }}
    >
      <Button type="submit" size="sm" variant={label === "Use this" ? "default" : "outline"} aria-label={`${label}: ${card.title}`} focusableWhenDisabled disabled={busy}>
        {label}
      </Button>
    </form>
  );
  const preview = (
    <Button type="button" size="sm" variant="ghost" aria-label={`Preview: ${card.title}`} aria-expanded={open} aria-controls={`${ids}-preview`} onClick={() => setOpen((was) => !was)}>
      Preview
    </Button>
  );

  return (
    <li className="card flex min-w-0 flex-col gap-2.5 px-5 pt-[1.125rem] pb-4 transition-[box-shadow,border-color] duration-150 hover:border-flow-line hover:shadow-md motion-reduce:transition-none">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <StepStrip card={card} />
        <StateChip card={card} />
      </div>
      <h3 className="section-title [overflow-wrap:anywhere] text-balance">{card.title}</h3>
      <p className="leading-[1.375rem] text-muted-foreground [overflow-wrap:anywhere]">
        {card.when && <b className="font-medium text-foreground">{card.when}</b>}
        {card.rest}
      </p>
      <div id={`${ids}-preview`} hidden={!open} className="flex flex-col gap-3 rounded-md bg-surface-2 p-3 text-sm">
        <ol aria-label={`Steps of ${card.title}`} className="flex list-decimal flex-col gap-1 pl-5 [overflow-wrap:anywhere]">
          {card.steps.map((step, i) => <li key={i}>{step}</li>)}
        </ol>
        {card.needs.length > 0 && (
          <div className="flex flex-col gap-1">
            <p id={`${ids}-needs`} className="font-medium">To set up for this business</p>
            <ul aria-labelledby={`${ids}-needs`} className="flex list-disc flex-col gap-1 pl-5 [overflow-wrap:anywhere]">
              {card.needs.map((need) => <li key={need}>{need}</li>)}
            </ul>
          </div>
        )}
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t pt-3">
        <span className="meta min-w-0 [overflow-wrap:anywhere]">
          {card.name} · {card.size}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {card.state.kind === "added" ? (
            <Link href={`/clients/${clientId}/workflows/${card.state.id}`} aria-label={`Open it: ${card.title}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Open it
            </Link>
          ) : card.state.kind === "deleted" ? (
            <>
              <AppLink href={`/clients/${clientId}/workflows?status=deleted`} aria-label={`See it in Deleted: ${card.title}`} className="text-sm">
                See it in Deleted
              </AppLink>
              {preview}
              {use("Add a copy")}
            </>
          ) : (
            <>
              {preview}
              {use("Use this")}
            </>
          )}
        </div>
      </div>
      {/* always in the page, so what lands in it is announced */}
      <div aria-live="polite" className="text-sm text-destructive [overflow-wrap:anywhere]">
        {refusal}
      </div>
    </li>
  );
}
