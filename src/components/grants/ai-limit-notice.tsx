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
