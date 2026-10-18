"use client";

import { useParams } from "next/navigation";
import { startTransition, useEffect } from "react";
import { recordEstimateView } from "@/app/(public)/e/[token]/actions";

// The customer's estimate page (Task 101): the first open is recorded once the page has loaded in a browser (rendering writes nothing), so
// a link scanner that only fetches the page starts no workflow. Draws nothing.
export function EstimateViewBeacon() {
  const { token } = useParams<{ token: string }>();
  useEffect(() => {
    startTransition(() => {
      void recordEstimateView(token);
    });
  }, [token]);
  return null;
}
