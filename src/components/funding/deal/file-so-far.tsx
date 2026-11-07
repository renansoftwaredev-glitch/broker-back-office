import { type Activity, activityText } from "@/components/contact-sections";
import { formatDateTime } from "@/lib/format";

// "The file so far" (spec §17.1 item 5): the newest six entries of the deal's history (two columns from 1280 px), the way to all of them
// (More's History) and the contact line from the client's own answer about texts (M5, §17.6 R18).
export function FileSoFar({ activities, all, timeZone, words, consent }: {
  activities: Activity[];
  all: string | null; // "All 24 entries", the words of the link to More's History; null when there are none
  timeZone: string;
  words: Parameters<typeof activityText>[1];
  consent: string;
}) {
  const newest = activities.slice(0, 6);
  return (
    <section aria-labelledby="file-so-far" className="mt-12">
      <h2 id="file-so-far" className="font-heading text-[1.375rem] leading-[1.875rem] font-medium">
        The file so far
      </h2>
      {newest.length === 0 ? (
        <p className="meta mt-3">Nothing yet. Notes and changes will appear here.</p>
      ) : (
        <ol className="mt-4 columns-2 gap-x-10 max-xl:columns-1">
          {newest.map((a) => (
            <li key={a.id} className="grid break-inside-avoid grid-cols-[9.5rem_minmax(0,1fr)] gap-4 border-t py-2 text-sm max-md:grid-cols-[minmax(0,1fr)] max-md:gap-0.5">
              <time dateTime={a.created_at} className="meta">
                {formatDateTime(a.created_at, timeZone)}
              </time>
              <span className="break-words">{activityText(a, words) || "Updated"}</span>
            </li>
          ))}
        </ol>
      )}
      <p className="meta mt-3 flex flex-wrap gap-x-2">
        {all && (
          <a href="#history" className="text-foreground underline underline-offset-4 hover:no-underline">
            {all}
          </a>
        )}
        <span>{consent}</span>
      </p>
    </section>
  );
}
