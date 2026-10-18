"use client";

import { useParams } from "next/navigation";
import { startTransition, useEffect } from "react";
import { recordEstimateView } from "@/app/(public)/e/[token]/actions";

// About how long a person looks at the page before it counts as opened (Ruling EN333 [A]).
export const VIEW_AFTER_MS = 2_000;

// The customer's estimate page (Task 101): the first open is recorded once the page has loaded in a browser (rendering writes nothing), so
// a link scanner that only fetches the page starts no workflow. Fix round 1 (EN333, M-6): and only once the page has been visible for
// about 2 seconds (a hidden tab counts from its first visibilitychange to visible), so a scanner that runs the page's script in the
// background (Safe Links detonation, sandboxed URL checks) does not use up the once-only first view. Draws nothing.
export function EstimateViewBeacon() {
  const { token } = useParams<{ token: string }>();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      if (document.visibilityState !== "visible" || timer) return;
      document.removeEventListener("visibilitychange", arm);
      timer = setTimeout(() => {
        startTransition(() => {
          void recordEstimateView(token);
        });
      }, VIEW_AFTER_MS);
    };
    arm();
    if (!timer) document.addEventListener("visibilitychange", arm);
    return () => {
      document.removeEventListener("visibilitychange", arm);
      if (timer) clearTimeout(timer);
    };
  }, [token]);
  return null;
}
