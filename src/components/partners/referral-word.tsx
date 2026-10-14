import { BadgeCheck, CircleCheckBig, CircleDot, CircleMinus, Hourglass, type LucideIcon } from "lucide-react";
import type { PartnerWord } from "@/lib/partners/referral-form";

// A referral's status as the partner sees it (Task 94b; spec §9.4): an icon and the word, never color alone.
const LOOK: Record<PartnerWord, [LucideIcon, string]> = {
  Received: [CircleDot, "bg-secondary text-secondary-foreground"],
  "In review": [Hourglass, "bg-info-soft text-info"],
  Approved: [BadgeCheck, "bg-brand-soft text-[oklch(0.42_0.09_70)]"],
  Funded: [CircleCheckBig, "bg-success-soft text-success"],
  "Not a fit": [CircleMinus, "bg-secondary text-muted-foreground"],
};

export function ReferralWord({ word }: { word: PartnerWord }) {
  const [Icon, look] = LOOK[word] ?? LOOK.Received;
  return (
    <span className={`inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs font-medium whitespace-nowrap ${look}`}>
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {word}
    </span>
  );
}
