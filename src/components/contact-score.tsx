import { AppLink } from "@/components/app-link";
import { Collapsible } from "@/components/collapsible";
import { reasonWords } from "@/lib/automation/scoring";

// The contact page's "Score" (Task 71): the score, and under "Why" each scoring event in words ("+10 booked an appointment, Oct 9"),
// newest first. Staff-facing only.

export type ScoreEvent = { id: number; event_kind: string; points: number; created_at: string };

export function ContactScore({ clientId, score, events, more, timeZone, scoring }: { clientId: number; score: number; events: ScoreEvent[]; more: boolean; timeZone: string; scoring: boolean }) {
  const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone });
  const sum = events.reduce((total, e) => total + e.points, 0);
  return (
    <>
      <p className="flex items-baseline gap-2">
        <span className="font-heading text-4xl font-semibold tabular-nums">{score}</span>{" "}
        <span className="meta">{score === 1 ? "point" : "points"}</span>
      </p>
      {events.length === 0 ? (
        <p className="meta">
          {scoring ? "No points yet." : "Scoring is not set up for this business. "}
          {!scoring && <AppLink href={`/clients/${clientId}/settings/scoring`}>Set up scoring</AppLink>}
        </p>
      ) : (
        <Collapsible flat title="Why">
          <ul className="flex flex-col gap-2 text-sm">
            {events.map((e) => {
              const [points, ...what] = reasonWords(e).split(" ");
              return (
                <li key={e.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3">
                  <span className="min-w-0 break-words">
                    <span className={`font-semibold tabular-nums ${e.points < 0 ? "text-destructive" : "text-success"}`}>{points}</span> {what.join(" ")}
                  </span>
                  <span className="meta tabular-nums">{day.format(new Date(e.created_at))}</span>
                </li>
              );
            })}
          </ul>
          {more && <p className="meta mt-3">Showing the latest {events.length}.</p>}
          {!more && sum !== score && <p className="meta mt-3">A score never goes below 0, so some points taken away did not count.</p>}
        </Collapsible>
      )}
    </>
  );
}
