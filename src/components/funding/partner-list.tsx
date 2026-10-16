import { CircleCheck, CirclePause, CircleDashed } from "lucide-react";
import Link from "next/link";
import { DataList } from "@/components/ui/data-list";
import { kindWord } from "@/lib/partners/auth";

// The partners table (Task 94a; mockup mock-partners-list). Status is an icon plus a word.
// Documents (Task 94d, review deviation 8): what is on file for the person who signs in now, in words (onFileWords).

export type PartnerRow = {
  id: number;
  code: string;
  name: string;
  kind: string;
  status: string;
  person: { name: string; email: string; lastSignIn: string } | null; // lastSignIn: already in words ("Never" or a date)
  documents: { ready: boolean; words: string };
};

export function PartnerStatus({ status }: { status: string }) {
  const paused = status === "paused";
  const Icon = paused ? CirclePause : CircleCheck;
  return (
    <span
      className={`inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs font-medium whitespace-nowrap ${paused ? "bg-secondary text-secondary-foreground" : "bg-success-soft text-success"}`}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {paused ? "Paused" : "Active"}
    </span>
  );
}

function Documents({ documents }: { documents: PartnerRow["documents"] }) {
  const Icon = documents.ready ? CircleCheck : CircleDashed;
  return (
    <span className={`inline-flex items-start gap-1.5 text-sm ${documents.ready ? "text-success" : "text-muted-foreground"}`}>
      <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      {documents.words}
    </span>
  );
}

// Task 98-3 (92-7 carry, audit S1): a data list, a table from 768 px and stacked rows below it (name and status, then type and code, then
// the person and the documents). The whole row opens the partner.
export function PartnersTable({ clientId, partners }: { clientId: number; partners: PartnerRow[] }) {
  return (
    <DataList
      caption="Partners"
      rows={partners}
      rowKey={(p) => p.id}
      columns={[
        {
          header: "Partner",
          phone: "title",
          className: "[overflow-wrap:anywhere]",
          cell: (p) => (
            <span className="flex flex-col">
              <Link href={`/clients/${clientId}/funding/partners/${p.id}`} className="row-link">{p.name}</Link>
              <span className="text-xs font-normal text-muted-foreground tabular-nums">{p.code}</span>
            </span>
          ),
        },
        { header: "Type", phone: "meta", cell: (p) => kindWord(p.kind) },
        {
          header: "Person",
          phone: "below",
          className: "[overflow-wrap:anywhere]",
          cell: (p) =>
            p.person && (
              <>
                {p.person.name}
                <span className="block text-xs text-muted-foreground">{p.person.email}</span>
              </>
            ),
        },
        { header: "Last sign-in", phone: "hide", className: "tabular-nums", cell: (p) => p.person?.lastSignIn },
        { header: "Documents", phone: "below", cell: (p) => <Documents documents={p.documents} /> },
        { header: "Status", phone: "aside", cell: (p) => <PartnerStatus status={p.status} /> },
      ]}
    />
  );
}
