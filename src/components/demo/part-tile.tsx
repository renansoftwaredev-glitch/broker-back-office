import { ArrowRight, Clock, HandCoins, type LucideIcon, PiggyBank } from "lucide-react";
import Link from "next/link";
import { Chip } from "@/components/ui/chip";
import { type Goal, GOAL_WORDS, type Part } from "@/lib/demo/office-parts";

const GOAL_ICONS: Record<Goal, LucideIcon> = { time: Clock, money: HandCoins, savings: PiggyBank };

// Task DS-5 (demo-sprint-spec.md §5 Flow C): one part of the full office, named by what the owner says. The whole tile is the link (the
// quote's link stretches over it, as the industry cards do), so each part opens in one click. Live or Sample data says in words what it is,
// and the link's description starts with it, so a list of links says it too (EN819, DS-5 review M6).
export function PartTile({ part, href }: { part: Part; href: string }) {
  const Glyph = GOAL_ICONS[part.goal];
  const about = `part-${part.key}`;
  return (
    <li className="card group relative flex min-w-0 flex-col gap-3 p-5 transition-shadow hover:shadow-md motion-reduce:transition-none max-md:p-4">
      <div className="flex items-center justify-between gap-3">
        {part.demo ? <Chip id={`${about}-kind`}>Sample data</Chip> : <Chip id={`${about}-kind`} tone="success" dot>Live</Chip>}
        <ArrowRight aria-hidden="true" className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
      </div>
      <h2 className="font-heading text-[1.1875rem] leading-[1.625rem] font-medium tracking-[-0.006em] text-balance">
        <span aria-hidden="true">&ldquo;</span>
        <Link
          href={href}
          aria-describedby={`${about}-kind ${about}`}
          className="rounded-sm after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
        >
          {part.ownerSays}
        </Link>
        <span aria-hidden="true">&rdquo;</span>
      </h2>
      <div id={about} className="flex flex-col gap-1">
        <p className="text-sm font-medium">{part.title}</p>
        <p className="text-sm leading-5 text-pretty text-muted-foreground">{part.line}</p>
      </div>
      <p className="meta mt-auto flex items-center gap-1.5 border-t pt-3">
        <Glyph aria-hidden="true" className="size-3.5 shrink-0" />
        {GOAL_WORDS[part.goal]}
      </p>
    </li>
  );
}
