import { CircleAlert, CircleCheck, Info, OctagonPause } from "lucide-react";
import Link from "next/link";
import { StopAllControl } from "@/components/prospecting/sending-controls";
import type { OutreachTile } from "@/lib/hq/outreach";

// Task R6e-1 (spec "HQ tile and Health"): Agency HQ's "Outreach needs you" tile for Trifecta's own account. Each line in words with a shape
// and one link to where it is dealt with; Stop all for owners and admins (the same control as Settings, Sending), its state for everyone.
const ICON = { danger: OctagonPause, warning: CircleAlert, info: Info } as const;
const TONE = { danger: "text-destructive", warning: "text-warning", info: "text-info" } as const;

export function HqOutreach({ tile }: { tile: OutreachTile }) {
  return (
    <section aria-labelledby="outreach-title" className="card flex min-w-0 flex-col">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-4 pb-3 max-md:px-4">
        <h2 id="outreach-title" className="section-title">Outreach needs you</h2>
        <Link href={`/clients/${tile.clientId}/prospecting/results`} className="text-sm font-medium underline underline-offset-2">{`Results for ${tile.name}`}</Link>
      </div>
      {tile.lines.length === 0 ? (
        <p className="flex items-center gap-2 border-t px-5 py-4 text-sm max-md:px-4"><CircleCheck aria-hidden="true" className="size-4 shrink-0 text-success" />Nothing in prospecting needs you now.</p>
      ) : (
        <ul aria-label="Outreach needs you" className="flex flex-col">
          {tile.lines.map((l) => {
            const Icon = ICON[l.tone];
            return (
              <li key={l.key} className="flex min-w-0 flex-col gap-2 border-t px-5 py-3 sm:flex-row sm:items-start sm:justify-between max-md:px-4">
                <p className="flex min-w-0 items-start gap-2 text-sm"><Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${TONE[l.tone]}`} /><span className="[overflow-wrap:anywhere]">{l.text}</span></p>
                <Link href={l.href} className="shrink-0 text-sm font-medium underline underline-offset-2">{l.label}</Link>
              </li>
            );
          })}
        </ul>
      )}
      <div className="border-t pt-3">
        <StopAllControl clientId={tile.clientId} stopped={tile.stopped} admin={tile.admin} />
      </div>
    </section>
  );
}
