import { CircleAlert, ExternalLink } from "lucide-react";
import type { LiveGoogle } from "@/lib/business-audit/google";
import type { PlaceLive } from "@/lib/business-audit/live";
import { formatDateTime } from "@/lib/format";

// Google's live data as shown (Audit Task 9; spec §5.6, §5.7, §5.10, §7): the listing, the 3 nearby places Google lists, and the live gaps,
// with the attribution Places data needs when it is shown without a map. No hooks: the audit page's panel and the printed report (Task 13)
// render it alike. Reviews and photos are never shown, so no author is credited.
// ponytail: the attribution is the text "Google Maps" at every width, which Google allows only where the logo has no room; the official logo
// file is not in the repository yet (it is Google's download). Add it to public/brand/ and show it above 640 px when it is.

const STATUS: Record<string, string> = { OPERATIONAL: "Open", CLOSED_TEMPORARILY: "Temporarily closed", CLOSED_PERMANENTLY: "Closed" };

export const LIVE_WORDS: Record<Exclude<LiveGoogle["state"], "ok">, string> = {
  demo: "Demo: Google data is not fetched for demo prospects.",
  no_place: "No Google listing was chosen for this audit.",
  not_set_up: "Google's data is not set up yet.",
  error: "Google data unavailable. Try again in a minute.",
};

const reviewsWords = (p: PlaceLive) =>
  p.rating === null && p.reviews === null ? "No rating yet" : `${p.rating === null ? "No rating" : `${p.rating.toFixed(1)} stars`} from ${p.reviews ?? 0} ${p.reviews === 1 ? "review" : "reviews"}`;

function MapsLink({ place, label }: { place: PlaceLive; label: string }) {
  if (!place.mapsUrl) return null;
  return (
    <a href={place.mapsUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-6 items-center gap-1 underline underline-offset-2">
      {label}<ExternalLink aria-hidden="true" className="size-3.5" /><span className="sr-only">{` of ${place.name} (opens Google Maps)`}</span>
    </a>
  );
}

export function GoogleAttribution({ at, zone }: { at: string | null; zone: string }) {
  return (
    <p className="text-xs text-muted-foreground">
      <span className="font-medium text-foreground">Google Maps</span>
      {at ? ` · Google data shown live on ${formatDateTime(at, zone)}` : null}
    </p>
  );
}

export function LiveGoogleView({ data, zone }: { data: LiveGoogle; zone: string }) {
  if (data.state !== "ok") return <p className="text-sm text-muted-foreground">{LIVE_WORDS[data.state]}</p>;
  const { place, nearby, term, findings } = data;
  return (
    <div className="flex min-w-0 flex-col gap-4 text-sm">
      {place ? (
        <section aria-label="The listing" className="flex flex-col gap-1">
          <p className="font-medium [overflow-wrap:anywhere]">{place.name}</p>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
            <dt className="text-muted-foreground">Status</dt><dd>{place.status ? (STATUS[place.status] ?? "Not shown") : "Not shown"}</dd>
            <dt className="text-muted-foreground">Reviews</dt><dd>{reviewsWords(place)}</dd>
            <dt className="text-muted-foreground">Hours</dt><dd>{place.hours ? "Listed" : "Not listed"}</dd>
            <dt className="text-muted-foreground">Website</dt><dd className="[overflow-wrap:anywhere]">{place.website ?? "Not listed"}</dd>
            <dt className="text-muted-foreground">Phone</dt><dd>{place.phone ?? "Not listed"}</dd>
          </dl>
          <MapsLink place={place} label="Open the listing" />
        </section>
      ) : (
        <p className="text-muted-foreground">Google no longer finds the chosen listing.</p>
      )}
      {findings.length > 0 && (
        <section aria-label="Gaps on Google Maps now" className="flex flex-col gap-1">
          <ul className="flex flex-col gap-1">
            {findings.map((f) => (
              <li key={f.key} className="flex items-start gap-1.5"><CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" /><span>Gap: {f.sentence}</span></li>
            ))}
          </ul>
        </section>
      )}
      {nearby.length > 0 && (
        <section aria-label="Nearby places" className="flex flex-col gap-1">
          <p className="font-medium">{`${nearby.length} nearby ${nearby.length === 1 ? "place" : "places"} Google lists for "${term}"`}</p>
          <ul className="flex flex-col gap-1">
            {nearby.map((n) => (
              <li key={n.id} className="[overflow-wrap:anywhere]">
                {n.name}: {reviewsWords(n)}, {n.website ? "website listed" : "no website listed"} · <MapsLink place={n} label="Map" />
              </li>
            ))}
          </ul>
        </section>
      )}
      <GoogleAttribution at={data.at} zone={zone} />
    </div>
  );
}
