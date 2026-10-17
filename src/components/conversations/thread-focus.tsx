"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";

// Focus on a phone (review M4, WCAG 2.4.3): below 768 px the list and the thread take turns on the screen, so the focused row or back link
// disappears as the other opens. Opening a thread puts focus on its heading; its back link puts focus back on the row it came from.
const NARROW = "(max-width: 767px)";
let cameFrom: number | null = null;

/** The conversation the back link just left, once: the list focuses its row. */
export function takeCameFrom(): number | null {
  const id = cameFrom;
  cameFrom = null;
  return id;
}

/** On a phone, focus the element with this id when the thread opens (the page keys the thread by conversation, so once per opening). */
export function FocusOnOpen({ target }: { target: string }) {
  useEffect(() => {
    if (window.matchMedia(NARROW).matches) document.getElementById(target)?.focus();
  }, [target]);
  return null;
}

/** "← Conversations" above a thread on a phone. */
export function BackToList({ href, from }: { href: string; from: number }) {
  return (
    <Link
      href={href}
      scroll={false}
      onClick={() => {
        cameFrom = from;
      }}
      className="inline-flex min-h-6 basis-full items-center gap-1 text-sm text-muted-foreground hover:text-foreground md:hidden"
      aria-label="Back to Conversations"
    >
      <ArrowLeft aria-hidden="true" className="size-4" />
      Conversations
    </Link>
  );
}
