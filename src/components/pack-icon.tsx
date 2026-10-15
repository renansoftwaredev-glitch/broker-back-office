import {
  Bot, Briefcase, CalendarCheck, CreditCard, Droplets, Dumbbell, Fan, Hammer, HandCoins, type LucideIcon, MessageSquareText, Package, Scale, UsersRound,
  Utensils,
} from "lucide-react";
import { createElement } from "react";
import { cn } from "cn";

// One icon per pack (Task 98-1), the same on the packs list and the pack's page. A pack added later gets the package icon until it has one.
const ICONS: Record<string, LucideIcon> = {
  hvac: Fan,
  plumbing: Droplets,
  roofing: Hammer,
  "law-firm": Scale,
  "ai-agency": Bot,
  "job-estimate": Briefcase,
  appointment: CalendarCheck,
  consult: UsersRound,
  b2b: MessageSquareText,
  membership: Dumbbell,
  visit: Utensils,
  funding: HandCoins,
  "credit-repair": CreditCard,
};

/** The pack's icon on a 36 px tile: brass for an industry, quiet for a starting point (`quiet`). Decorative: the pack's name is beside it. */
export function PackTile({ packKey, quiet = false, className }: { packKey: string; quiet?: boolean; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-md [&_svg]:size-[1.125rem]",
        quiet ? "bg-secondary text-foreground" : "bg-brand-soft text-brand-strong",
        className,
      )}
    >
      {createElement((Object.hasOwn(ICONS, packKey) && ICONS[packKey]) || Package)}
    </span>
  );
}
