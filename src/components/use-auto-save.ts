"use client";

import { useEffect, useReducer, useRef } from "react";
import type { ActionResult } from "@/lib/actions/result";

// Saves a value a moment after the last edit, with no Save button (GHL's builder saves as you go, A3). The status reads "Saved",
// "Saving…" or "Not saved: <reason>". Saves go one after another, each with the latest value, so a failed save loses nothing: the
// next one carries the whole value again. A save refused because someone else changed the record stops saving until the page is
// reloaded, since every later save would be refused too.

// CODE_MESSAGES.WF001 (src/lib/actions/common.ts) says exactly this; a test keeps the two equal.
export const CONFLICT_MESSAGE = "Someone else changed this workflow. Reload to see their version.";
const OFFLINE = "Could not reach the server. Check your connection.";

export type AutoSaveState = { status: "saved" | "saving" | "error"; message: string; stopped: boolean };
export type AutoSaveEvent = { type: "edit" } | { type: "saved" } | { type: "failed"; reason: string } | { type: "conflict" };

export const initialAutoSave: AutoSaveState = { status: "saved", message: "Saved", stopped: false };

export function autoSaveReducer(state: AutoSaveState, event: AutoSaveEvent): AutoSaveState {
  if (state.stopped) return state;
  switch (event.type) {
    case "edit":
      return { status: "saving", message: "Saving…", stopped: false };
    case "saved":
      return initialAutoSave;
    case "failed":
      return { status: "error", message: `Not saved: ${event.reason}`, stopped: false };
    case "conflict":
      return { status: "error", message: `Not saved: ${CONFLICT_MESSAGE}`, stopped: true };
  }
}

// The timing, apart from React so it can be tested with fake timers. `edit` (re)starts the delay; `flush` saves a waiting edit now.
// "saved" is sent only when no newer edit is waiting.
export function createAutoSaver<T>(save: (value: T) => Promise<ActionResult<unknown>>, dispatch: (event: AutoSaveEvent) => void, delayMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let latest: T;
  let edits = 0;
  let stopped = false;
  let queue = Promise.resolve();

  async function run(value: T, edit: number) {
    if (stopped) return;
    let result: ActionResult<unknown>;
    try {
      result = await save(value);
    } catch {
      dispatch({ type: "failed", reason: OFFLINE });
      return;
    }
    if (result.ok) {
      if (edit === edits) dispatch({ type: "saved" });
    } else if (result.error === CONFLICT_MESSAGE) {
      stopped = true;
      dispatch({ type: "conflict" });
    } else {
      dispatch({ type: "failed", reason: Object.values(result.fieldErrors ?? {})[0] ?? result.error });
    }
  }

  function start() {
    timer = undefined;
    const value = latest;
    const edit = edits;
    queue = queue.then(() => run(value, edit));
  }

  return {
    edit(value: T) {
      if (stopped) return;
      latest = value;
      edits += 1;
      dispatch({ type: "edit" });
      clearTimeout(timer);
      timer = setTimeout(start, delayMs);
    },
    flush() {
      if (timer === undefined) return;
      clearTimeout(timer);
      start();
    },
  };
}

// The status for `value`, saved with `save` `delayMs` after the last change. The first value is the one loaded, so it is not saved.
// While something is not saved, leaving the page asks first; moving to another page of the app saves what is waiting.
export function useAutoSave<T>(value: T, save: (value: T) => Promise<ActionResult<{ updated_at: string }>>, delayMs = 1500): { status: AutoSaveState["status"]; message: string } {
  const [state, dispatch] = useReducer(autoSaveReducer, initialAutoSave);
  const saveRef = useRef(save);
  const saver = useRef<ReturnType<typeof createAutoSaver<T>> | null>(null);
  const loaded = useRef(value);

  useEffect(() => {
    saveRef.current = save;
  });

  useEffect(() => {
    const current = createAutoSaver<T>((next) => saveRef.current(next), dispatch, delayMs);
    saver.current = current;
    return () => current.flush();
  }, [delayMs]);

  useEffect(() => {
    if (value !== loaded.current) saver.current?.edit(value);
  }, [value]);

  useEffect(() => {
    if (state.status === "saved") return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [state.status]);

  return { status: state.status, message: state.message };
}
