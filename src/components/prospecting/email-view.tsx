import { CircleAlert, CircleCheck, Clock } from "lucide-react";
import { Chip } from "@/components/ui/chip";
import { statedWords } from "@/lib/outreach/lead-words";
import type { EmailCheck } from "@/lib/outreach/screens";

// A lead's first email as a person reads it before approving it (Task R6a-7; Screen decision 4, the mock leads.html): who it is from and to,
// how it sends, the subject and body as checked, the footer the send adds, and both checks in words and a shape (Screen decision 14:
// "Rules check", "Fact check"). No hooks: the Ready list (a client component) and the lead drawer (a server component) both show it.
export function EmailView({ email, to, sends, numbers }: { email: EmailCheck; to: string | null; sends: string; numbers?: Map<string, number> }) {
  const cited = numbers ? email.factIds.map((id) => numbers.get(id)).filter((n): n is number => n !== undefined) : [];
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-sm">
        <dt className="meta">From</dt><dd className="[overflow-wrap:anywhere]">{email.sender ?? "The run's sender"}</dd>
        <dt className="meta">To</dt><dd className="[overflow-wrap:anywhere]">{to ?? "No address"}</dd>
        <dt className="meta">Sends</dt><dd>{sends}</dd>
        <dt className="meta">Subject</dt><dd className="font-medium [overflow-wrap:anywhere]">{email.subject ?? "No subject"}</dd>
      </dl>
      <div className="rounded-md border bg-card px-4 py-3 text-sm leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]">{email.body}</div>
      {cited.length > 0 && <p className="meta">{statedWords(cited)}</p>}
      <p className="meta">Footer, added when it sends: the sender&apos;s name, Trifecta&apos;s postal address, why they got this email, and a link to stop more.</p>
      <div className="flex flex-wrap items-center gap-2">
        {email.rules === "passed" ? <Chip tone="success"><CircleCheck aria-hidden="true" />Rules check passed</Chip> : <Chip tone="danger"><CircleAlert aria-hidden="true" />Rules check: not passed</Chip>}
        {email.fact === "supported" ? <Chip tone="success"><CircleCheck aria-hidden="true" />Fact check passed</Chip>
          : email.fact === "unsupported" ? <Chip tone="danger"><CircleAlert aria-hidden="true" />Fact check: not supported</Chip>
            : <Chip tone="neutral"><Clock aria-hidden="true" />Fact check not done yet</Chip>}
      </div>
      {[...email.problems, ...email.factReasons].length > 0 && (
        <ul className="list-disc pl-5 text-sm text-destructive">{[...email.problems, ...email.factReasons].map((p) => <li key={p}>{p}</li>)}</ul>
      )}
      {!email.passed && <p className="meta">It can be approved only once both checks pass.</p>}
    </div>
  );
}
