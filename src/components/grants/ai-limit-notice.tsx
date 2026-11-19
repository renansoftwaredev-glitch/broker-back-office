import { TriangleAlert } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { formatMoney } from "@/lib/format";

export type AiLimitWords = { text: string; link: { label: "Raise limit"; href: string } | null };

// Phase 3 Task 16 (spec §6.7, §14, §16.2): what a person reads when grant research would pass the client account's monthly AI limit. Owners
// and admins read the reserve figure (null: the limit is already reached, so there is no figure) and get the Raise limit link to the
// existing setting; staff read no figure and are told to ask one. The limit itself is never changed by research (P3-10).
export function aiLimitWords(role: "owner" | "admin" | "staff", reserveCents: number | null, clientId: number): AiLimitWords {
  if (role === "staff") return { text: "This month's AI limit would be passed. Ask an owner or admin.", link: null };
  return {
    text: reserveCents === null
      ? "This client account has reached its monthly AI limit. An owner or admin can raise it in Settings."
      : `Research needs about ${formatMoney(reserveCents)} more than this month's AI limit allows. Raise the limit to go on.`,
    link: { label: "Raise limit", href: `/clients/${clientId}/settings/connections` },
  };
}

/** A reserve in microcents as whole cents, rounded up, so the figure shown is never below the most it may cost. */
export const reserveCents = (microcents: number): number => Math.ceil(microcents / 1_000_000);

// Task 26 carry 6 (spec §6.7, §15.1): the yes asked before research spends. Owners and admins read the worst-case reserve (null: not
// computed); staff read no figure.
export function spendWords(role: "owner" | "admin" | "staff", reserve: number | null): string {
  if (role === "staff" || reserve === null) return "This will use part of this month's AI allowance. Continue?";
  return reserve === 0
    ? "Everything this reads is read already, so it uses none of this month's AI allowance. Continue?"
    : `This may use up to ${formatMoney(reserve)} of this month's AI allowance. Continue?`;
}

// Task 26 carry 7 (spec §6.7, §16.2): research that stopped at the monthly AI limit, on the Funder research page. Nothing restarts on its
// own once the limit is raised, so owners and admins are told to start it again, with the setting's link; staff get no link and no figure.
export function pausedWords(role: "owner" | "admin" | "staff", clientId: number): AiLimitWords {
  const head = "Research paused at this client account's monthly AI limit.";
  return role === "staff"
    ? { text: `${head} Ask an owner or admin to raise it.`, link: null }
    : { text: `${head} Raise the limit, then start the research again.`, link: { label: "Raise limit", href: `/clients/${clientId}/settings/connections` } };
}

export function AiLimitNotice({ words }: { words: AiLimitWords }) {
  return (
    <p role="note" className="flex items-start gap-2 rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning">
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>
        {words.text}
        {words.link && (
          <>
            {" "}
            <AppLink href={words.link.href} className="font-medium">{words.link.label}</AppLink>
          </>
        )}
      </span>
    </p>
  );
}
