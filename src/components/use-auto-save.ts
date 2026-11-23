"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";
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

// The timing, apart from React so it can be tested with fake timers. `edit` (re)starts the delay. The saver knows whether the latest
// edit is saved ("dirty" until it is): `flush` saves now an edit waiting for its delay or one whose save failed, so leaving the page or
// "Try again" never drops it. "saved" is sent only when no newer edit is waiting. `enqueue` puts other work (a publish) in the same line
// as the saves, so a save never runs while it does.
export function createAutoSaver<T>(save: (value: T) => Promise<ActionResult<unknown>>, dispatch: (event: AutoSaveEvent) => void, delayMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let latest: T;
  let edits = 0; // edits made
  let saved = 0; // the newest edit saved
  let queued = -1; // the edit whose save is waiting in line or on its way
  let stopped = false;
  let queue: Promise<unknown> = Promise.resolve();

  async function run(value: T, edit: number) {
    try {
      if (stopped) return;
      let result: ActionResult<unknown>;
      try {
        result = await save(value);
      } catch {
        dispatch({ type: "failed", reason: OFFLINE });
        return;
      }
      if (result.ok) {
        saved = Math.max(saved, edit);
        if (edit === edits) dispatch({ type: "saved" });
      } else if (result.error === CONFLICT_MESSAGE) {
        stopped = true;
        dispatch({ type: "conflict" });
      } else {
        dispatch({ type: "failed", reason: Object.values(result.fieldErrors ?? {})[0] ?? result.error });
      }
    } finally {
      if (queued === edit) queued = -1;
    }
  }

  function start() {
    timer = undefined;
    const value = latest;
    const edit = edits;
    queued = edit;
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
      if (stopped || saved === edits) return;
      if (timer !== undefined) {
        clearTimeout(timer);
        start();
      } else if (queued !== edits) {
        dispatch({ type: "edit" }); // "Saving…" again, so a second failure is announced too
        start(); // the last save of this edit failed: send it again
      }
    },
    enqueue<R>(task: () => Promise<R>): Promise<R> {
      const done = queue.then(task);
      queue = done.catch(() => undefined);
      return done;
    },
    dirty: () => saved !== edits,
  };
}

// The saver of a mounted builder: unmounting (moving to another page of the app) saves what is not saved yet.
export function connectAutoSaver<T>(save: (value: T) => Promise<ActionResult<unknown>>, dispatch: (event: AutoSaveEvent) => void, delayMs: number) {
  const saver = createAutoSaver(save, dispatch, delayMs);
  return { saver, disconnect: () => saver.flush() };
}

export const LEAVE_QUESTION = "Leave this page? Your last change is not saved yet.";

// While something is not saved, a click on a link to another page asks first (as the browser asks before a reload or a typed address).
// A capture listener on the document runs before the app's own link handling; refusing stops the click there. Links that open elsewhere
// (a new tab, a download, a modifier key), links to a place on this same page and links marked data-stay pass.
export function guardLinks(
  doc: Pick<Document, "addEventListener" | "removeEventListener">,
  here: { href: string },
  ask: () => boolean,
): () => void {
  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    // data-stay: a link that changes what this page shows, not the page (the builder's tabs, Task 95e)
    if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download") || link.hasAttribute("data-stay")) return;
    const to = new URL(link.href, here.href);
    const from = new URL(here.href);
    if (to.origin !== from.origin || (to.pathname === from.pathname && to.search === from.search)) return;
    if (!ask()) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  doc.addEventListener("click", onClick, true);
  return () => doc.removeEventListener("click", onClick, true);
}

/**
 * ES-2b fix round 1: while `pending()` says something is not saved (or not sent), leaving the page asks first: the browser's own question
 * before a reload, a closed tab or a typed address, and `question` before a link to another page of the app (guardLinks). Returns the
 * cleanup.
 */
export function guardLeaving(pending: () => boolean, question: string): () => void {
  const ask = (event: BeforeUnloadEvent) => {
    if (pending()) event.preventDefault();
  };
  window.addEventListener("beforeunload", ask);
  const unguard = guardLinks(document, window.location, () => !pending() || window.confirm(question));
  return () => {
    window.removeEventListener("beforeunload", ask);
    unguard();
  };
}

// The status for `value`, saved with `save` `delayMs` after the last change. The first value is the one loaded, so it is not saved.
// While something is not saved, leaving the page asks first, and moving to another page of the app saves what is waiting. `retry` sends
// a failed save again ("Try again"); `enqueue` runs other work in line with the saves.
export function useAutoSave<T>(
  value: T,
  save: (value: T) => Promise<ActionResult<{ updated_at: string }>>,
  delayMs = 1500,
): { status: AutoSaveState["status"]; message: string; canRetry: boolean; retry: () => void; enqueue: <R>(task: () => Promise<R>) => Promise<R> } {
  const [state, dispatch] = useReducer(autoSaveReducer, initialAutoSave);
  const saveRef = useRef(save);
  const saver = useRef<ReturnType<typeof createAutoSaver<T>> | null>(null);
  const loaded = useRef(value);

  useEffect(() => {
    saveRef.current = save;
  });

  useEffect(() => {
    const connection = connectAutoSaver<T>((next) => saveRef.current(next), dispatch, delayMs);
    saver.current = connection.saver;
    return connection.disconnect;
  }, [delayMs]);

  useEffect(() => {
    if (value !== loaded.current) saver.current?.edit(value);
  }, [value]);

  useEffect(() => {
    if (state.status === "saved") return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    const unguard = guardLinks(document, window.location, () => window.confirm(LEAVE_QUESTION));
    return () => {
      window.removeEventListener("beforeunload", ask);
      unguard();
    };
  }, [state.status]);

  const retry = useCallback(() => saver.current?.flush(), []);
  const enqueue = useCallback(<R,>(task: () => Promise<R>) => (saver.current ? saver.current.enqueue(task) : task()), []);
  return { status: state.status, message: state.message, canRetry: state.status === "error" && !state.stopped, retry, enqueue };
}
