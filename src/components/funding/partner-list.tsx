import { CircleCheck, CirclePause, CircleDashed } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { kindWord } from "@/lib/partners/auth";

// The partners table (Task 94a; mockup mock-partners-list): a table from 768 px, stacked rows below it. Status is an icon plus a word.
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

export function PartnersTable({ clientId, partners }: { clientId: number; partners: PartnerRow[] }) {
  const href = (id: number) => `/clients/${clientId}/funding/partners/${id}`;
  return (
    <>
      <div className="card hidden overflow-x-auto md:block">
        <table className="data-table">
          <caption className="sr-only">Partners</caption>
          <thead>
            <tr>
              {["Partner", "Type", "Person", "Last sign-in", "Documents", "Status"].map((heading) => (
                <th key={heading} scope="col">
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {partners.map((p) => (
              <tr key={p.id}>
                <th scope="row" className="font-normal [overflow-wrap:anywhere]">
                  <AppLink href={href(p.id)} className="font-medium">
                    {p.name}
                  </AppLink>
                  <span className="block text-xs text-muted-foreground tabular-nums">{p.code}</span>
                </th>
                <td>{kindWord(p.kind)}</td>
                <td className="[overflow-wrap:anywhere]">
                  {p.person?.name}
                  <span className="block text-xs text-muted-foreground">{p.person?.email}</span>
                </td>
                <td className="tabular-nums">{p.person?.lastSignIn}</td>
                <td>
                  <Documents documents={p.documents} />
                </td>
                <td>
                  <PartnerStatus status={p.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul aria-label="Partners" className="card divide-y md:hidden">
        {partners.map((p) => (
          <li key={p.id} className="flex flex-col gap-1 px-4 py-3 [overflow-wrap:anywhere]">
            <div className="flex items-start justify-between gap-3">
              <AppLink href={href(p.id)} className="font-medium">
                {p.name}
              </AppLink>
              <PartnerStatus status={p.status} />
            </div>
            <p className="meta">{`${p.code} · ${kindWord(p.kind)}`}</p>
            {p.person && <p className="text-sm">{`${p.person.name} · ${p.person.email}`}</p>}
            {p.person && <p className="meta">{`Last sign-in: ${p.person.lastSignIn}`}</p>}
            <Documents documents={p.documents} />
          </li>
        ))}
      </ul>
    </>
  );
}
