"use client";

import { usePathname } from "next/navigation";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";

// Gate 3C carry (Task 42c): a page-level status line for what an action did. An action whose button leaves the page once it refreshes
// (the Strategy page's Start strategy research and Build the strategy brief) says its result here: the line sits in the page header
// (PageHeader renders ActionStatusLine), its words live in the grant pages' layout (ActionStatus), so they outlive the refresh, and focus moves
// to it, never lost to the page (WCAG 2.4.3), as ConnectionsNotice does. A new page starts with none. Outside a provider useActionStatus gives
// null, the caller keeps its own line, and ActionStatusLine draws nothing. Task 42d (task-42c-review.md Minor 1): the words are dropped once
// the path changes, so coming back to a page never shows the last action's words again, and focus moves once per action (its turn), never
// because the line was drawn again.
type Said = { words: string; turn: number; take: (turn: number) => boolean };
const SayContext = createContext<((words: string) => void) | null>(null);
const SaidContext = createContext<Said | null>(null);

export const useActionStatus = () => useContext(SayContext);

export function ActionStatus({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [said, setSaid] = useState({ words: "", turn: 0, path });
  const focused = useRef(0); // the last turn whose words took focus
  // another page: the last page's words are dropped, not kept for a return (state reset during render, as React does for a changed prop)
  if (said.path !== path) setSaid({ words: "", turn: said.turn, path });
  const take = (turn: number) => turn > focused.current && ((focused.current = turn), true);
  return (
    <SayContext value={(words) => setSaid((current) => ({ words, turn: current.turn + 1, path }))}>
      <SaidContext value={{ words: said.path === path ? said.words : "", turn: said.turn, take }}>{children}</SaidContext>
    </SayContext>
  );
}

export function ActionStatusLine() {
  const said = useContext(SaidContext);
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (said?.words && said.take(said.turn)) ref.current?.focus();
  }, [said]);
  if (!said) return null;
  return (
    <p ref={ref} id="action-status" role="status" tabIndex={-1} className="max-w-[62ch] text-sm font-medium outline-none empty:sr-only">
      {said.words}
    </p>
  );
}
