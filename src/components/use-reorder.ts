"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useSubmit } from "@/components/use-submit";
import type { ActionResult } from "@/lib/actions/result";

export const moveButtonId = (prefix: string, id: number, direction: "up" | "down") => `${prefix}-${id}-${direction}`;

// Moves an item up or down in a list the server keeps in order. Each press sends the whole new order, then the page is read
// again. Focus stays on the button that was pressed (at an end of the list, where that button is off, on the other one),
// and the move is announced. Presses while a move is on its way are ignored.
export function useReorder(prefix: string, items: { id: number; name: string }[], save: (ids: number[]) => Promise<ActionResult<unknown>>) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [announcement, setAnnouncement] = useState("");
  const refocus = useRef<string | null>(null);
  const order = items.map((item) => item.id).join();

  // The server's new order has arrived and the list is drawn again: the pressed button may be a new element.
  useEffect(() => {
    if (refocus.current) document.getElementById(refocus.current)?.focus();
    refocus.current = null;
  }, [order]);

  // `focus`: the id of what keeps focus once the new order is drawn (Task 98-4e: a stage's ⋮), else the Up or Down button pressed
  async function move(index: number, by: -1 | 1, focus?: string) {
    const item = items[index];
    const to = index + by;
    if (busy || !item || to < 0 || to >= items.length) return;
    setAnnouncement("");
    const ids = items.map((i) => i.id);
    [ids[index], ids[to]] = [ids[to]!, ids[index]!];
    if (!(await submit(() => save(ids)))) return;
    const atEnd = to === 0 || to === items.length - 1;
    refocus.current = focus ?? moveButtonId(prefix, item.id, (by < 0) !== atEnd ? "up" : "down");
    setAnnouncement(`Moved ${item.name} ${by < 0 ? "up" : "down"}, now ${to + 1} of ${items.length}.`);
    router.refresh();
  }

  // Task 98-4e: a drag puts an item at any place (`to`, its index once moved); a pointer only, so focus is left where it is
  async function place(from: number, to: number) {
    const item = items[from];
    if (busy || !item || from === to || to < 0 || to >= items.length) return;
    setAnnouncement("");
    const ids = items.map((i) => i.id);
    ids.splice(to, 0, ...ids.splice(from, 1));
    if (!(await submit(() => save(ids)))) return;
    setAnnouncement(`Moved ${item.name} to ${to + 1} of ${items.length}.`);
    router.refresh();
  }

  return { move, place, busy, error, announcement };
}
