"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";

// Focus when the thread opens or closes (review M4 and re-review R1-L1, WCAG 2.4.3). Below 768 px the list and the thread take turns on the
// screen, so the focused row or back link disappears as the other opens: opening a thread puts focus on its heading. Closing one (its back
// link on a phone; Mark unread, Archive and Bring back at any width) records the conversation it leaves and what happened, and the list puts
// focus on that row, or the row now in its place, or the tabs, and says what happened in its status line.
const NARROW = "(max-width: 767px)";
let cameFrom: number | null = null;
/** The window event that carries what happened (its detail: the words), for the list's status line. */
export const THREAD_CLOSED = "conversations:closed";

/** Before closing the thread: the conversation it leaves, and the words the list says (none for the back link). */
export function leaveThread(id: number, words = "") {
  cameFrom = id;
  if (words) window.dispatchEvent(new CustomEvent(THREAD_CLOSED, { detail: words }));
}

/** The conversation just left, once: the list focuses its row (or the one in its place). */
export function takeCameFrom(): number | null {
  const from = cameFrom;
  cameFrom = null;
  return from;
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
      onClick={() => leaveThread(from)}
      className="inline-flex min-h-6 basis-full items-center gap-1 text-sm text-muted-foreground hover:text-foreground md:hidden"
      aria-label="Back to Conversations"
    >
      <ArrowLeft aria-hidden="true" className="size-4" />
      Conversations
    </Link>
  );
}
