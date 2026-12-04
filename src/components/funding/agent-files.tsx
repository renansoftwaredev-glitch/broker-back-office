import Link from "next/link";
import { formatDateTime } from "@/lib/format";

// Broker P1 Task 7 (spec 6.2 step 3): Funding HQ's "Sent by agents": files an agent sent that are still in the first stage, each with the
// agent and what it still misses. Hidden when there are none.
export type AgentFileRow = { opportunity_id: number; deal_name: string; partner_name: string; sent_at: string; missing: string[] };

export function AgentFiles({ clientId, files, timeZone }: { clientId: number; files: AgentFileRow[]; timeZone: string }) {
  if (files.length === 0) return null;
  return (
    <section aria-labelledby="hq-agents" className="card flex flex-col">
      <div className="flex flex-col gap-1 px-5 pt-5">
        <h2 id="hq-agents" className="section-title">
          Sent by agents
        </h2>
        <p className="meta">New files from your agents, with what they still miss.</p>
      </div>
      <ul className="divide-y border-t mt-3">
        {files.map((f) => (
          <li key={f.opportunity_id} className="flex flex-col gap-0.5 px-5 py-3 [overflow-wrap:anywhere]">
            <Link href={`/clients/${clientId}/opportunities/${f.opportunity_id}`} className="font-medium underline underline-offset-4 hover:no-underline">
              {f.deal_name}
            </Link>
            <span className="meta">{`from ${f.partner_name} · ${formatDateTime(f.sent_at, timeZone)}`}</span>
            <span className="text-sm">{f.missing.length > 0 ? `Missing: ${f.missing.join(", ")}` : "Nothing missing"}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
