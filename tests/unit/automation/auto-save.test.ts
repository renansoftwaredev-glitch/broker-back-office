import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type AutoSaveState, autoSaveReducer, CONFLICT_MESSAGE, connectAutoSaver, createAutoSaver, guardLinks, initialAutoSave } from "@/components/use-auto-save";
import type { ActionResult } from "@/lib/actions/result";

type Save = (value: string) => Promise<ActionResult<{ updated_at: string }>>;
const saved: ActionResult<{ updated_at: string }> = { ok: true, data: { updated_at: "2026-10-10T10:00:00.000001+00:00" } };

// The saver with the reducer behind it, as useAutoSave wires them.
function harness(save: Save) {
  let state: AutoSaveState = initialAutoSave;
  const saver = createAutoSaver(save, (event) => (state = autoSaveReducer(state, event)), 1500);
  return { saver, state: () => ({ status: state.status, message: state.message }) };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test("edits within the delay save once", async () => {
  const save = vi.fn<Save>().mockResolvedValue(saved);
  const { saver, state } = harness(save);
  expect(state()).toEqual({ status: "saved", message: "Saved" });
  saver.edit("W");
  await vi.advanceTimersByTimeAsync(1000);
  saver.edit("Wa");
  await vi.advanceTimersByTimeAsync(1000);
  saver.edit("Wait");
  expect(state()).toEqual({ status: "saving", message: "Saving…" });
  await vi.advanceTimersByTimeAsync(1499);
  expect(save).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith("Wait");
  expect(state()).toEqual({ status: "saved", message: "Saved" });
});

test("a conflict shows the reload message and stops saving", async () => {
  const save = vi.fn<Save>().mockResolvedValue({ ok: false, error: CONFLICT_MESSAGE });
  const { saver, state } = harness(save);
  saver.edit("one");
  await vi.advanceTimersByTimeAsync(1500);
  expect(state()).toEqual({ status: "error", message: "Not saved: Someone else changed this workflow. Reload to see their version." });
  saver.edit("two");
  await vi.advanceTimersByTimeAsync(5000);
  expect(save).toHaveBeenCalledTimes(1);
  expect(state().message).toBe("Not saved: Someone else changed this workflow. Reload to see their version.");
});

test("a failed save keeps the edit and says Not saved", async () => {
  const save = vi
    .fn<Save>()
    .mockResolvedValueOnce({ ok: false, error: "Could not save the workflow. Please try again." })
    .mockResolvedValueOnce({ ok: false, error: "Check the highlighted fields.", fieldErrors: { name: "Enter a name" } })
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(saved);
  const { saver, state } = harness(save);
  saver.edit("first");
  await vi.advanceTimersByTimeAsync(1500);
  expect(state()).toEqual({ status: "error", message: "Not saved: Could not save the workflow. Please try again." });
  saver.edit("first and second"); // the next save carries the whole value, the edit that failed included
  await vi.advanceTimersByTimeAsync(1500);
  expect(save).toHaveBeenLastCalledWith("first and second");
  expect(state().message).toBe("Not saved: Enter a name"); // the field's own message, not the form-level one
  saver.edit("third");
  await vi.advanceTimersByTimeAsync(1500);
  expect(state().message).toBe("Not saved: Could not reach the server. Check your connection.");
  saver.edit("fourth");
  await vi.advanceTimersByTimeAsync(1500);
  expect(state()).toEqual({ status: "saved", message: "Saved" });
});

test("an edit made while a save is on its way is saved after it, and Saved waits for the last one", async () => {
  let finish: (value: ActionResult<{ updated_at: string }>) => void = () => {};
  const save = vi.fn<Save>().mockImplementationOnce(() => new Promise((resolve) => (finish = resolve))).mockResolvedValue(saved);
  const { saver, state } = harness(save);
  saver.edit("a");
  await vi.advanceTimersByTimeAsync(1500);
  saver.edit("ab");
  await vi.advanceTimersByTimeAsync(1500); // the second save waits for the first
  expect(save).toHaveBeenCalledTimes(1);
  finish(saved);
  await vi.advanceTimersByTimeAsync(0);
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenLastCalledWith("ab");
  expect(state()).toEqual({ status: "saved", message: "Saved" });
});

test("a saved answer for an older edit does not say Saved while a newer edit waits", async () => {
  let finish: (value: ActionResult<{ updated_at: string }>) => void = () => {};
  const save = vi.fn<Save>().mockImplementationOnce(() => new Promise((resolve) => (finish = resolve))).mockResolvedValue(saved);
  const { saver, state } = harness(save);
  saver.edit("a");
  await vi.advanceTimersByTimeAsync(1500); // "a" is on its way
  saver.edit("ab");
  finish(saved);
  await vi.advanceTimersByTimeAsync(0);
  expect(state().status).toBe("saving");
  await vi.advanceTimersByTimeAsync(1500);
  expect(save).toHaveBeenLastCalledWith("ab");
  expect(state().status).toBe("saved");
});

test("leaving the page saves an edit still waiting for its delay", async () => {
  const save = vi.fn<Save>().mockResolvedValue(saved);
  const { saver } = harness(save);
  saver.edit("last words");
  saver.flush();
  await vi.advanceTimersByTimeAsync(0);
  expect(save).toHaveBeenCalledWith("last words");
  await vi.advanceTimersByTimeAsync(5000);
  expect(save).toHaveBeenCalledTimes(1);
});

test("the reducer only moves forward from a conflict by a reload", () => {
  const stopped = autoSaveReducer(initialAutoSave, { type: "conflict" });
  expect(autoSaveReducer(stopped, { type: "edit" })).toBe(stopped);
  expect(autoSaveReducer(stopped, { type: "saved" })).toBe(stopped);
});

// ---- fix round 1: nothing is dropped when the page is left, and a publish never runs beside a save

test("flush after a failed save sends the edit again, and nothing more once it is saved", async () => {
  const save = vi.fn<Save>().mockResolvedValueOnce({ ok: false, error: "Could not save the workflow. Please try again." }).mockResolvedValue(saved);
  const { saver, state } = harness(save);
  saver.edit("kept");
  await vi.advanceTimersByTimeAsync(1500);
  expect(state().status).toBe("error");
  expect(saver.dirty()).toBe(true);
  saver.flush(); // "Try again", or leaving the page
  await vi.advanceTimersByTimeAsync(0);
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenLastCalledWith("kept");
  expect(state()).toEqual({ status: "saved", message: "Saved" });
  expect(saver.dirty()).toBe(false);
  saver.flush();
  await vi.advanceTimersByTimeAsync(5000);
  expect(save).toHaveBeenCalledTimes(2);
});

test("Try again says Saving… while it sends, so a second failure is announced again (Task 13 carry)", async () => {
  const failed: ActionResult<{ updated_at: string }> = { ok: false, error: "Could not save the workflow. Please try again." };
  let finish: (value: ActionResult<{ updated_at: string }>) => void = () => {};
  const save = vi.fn<Save>().mockResolvedValueOnce(failed).mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  const { saver, state } = harness(save);
  saver.edit("kept");
  await vi.advanceTimersByTimeAsync(1500);
  expect(state().status).toBe("error");
  saver.flush();
  expect(state()).toEqual({ status: "saving", message: "Saving…" });
  await vi.advanceTimersByTimeAsync(0); // the save is on its way
  finish(failed);
  await vi.advanceTimersByTimeAsync(0);
  expect(state()).toEqual({ status: "error", message: "Not saved: Could not save the workflow. Please try again." });
});

test("flush does not send an edit a second time while its save is on its way", async () => {
  let finish: (value: ActionResult<{ updated_at: string }>) => void = () => {};
  const save = vi.fn<Save>().mockImplementationOnce(() => new Promise((resolve) => (finish = resolve))).mockResolvedValue(saved);
  const { saver } = harness(save);
  saver.edit("once");
  await vi.advanceTimersByTimeAsync(1500);
  saver.flush();
  finish(saved);
  await vi.advanceTimersByTimeAsync(0);
  expect(save).toHaveBeenCalledTimes(1);
});

test("unmounting the builder saves an edit still waiting (the hook's cleanup is the connection's disconnect)", async () => {
  const save = vi.fn<Save>().mockResolvedValue(saved);
  let state: AutoSaveState = initialAutoSave;
  const { saver, disconnect } = connectAutoSaver(save, (event) => (state = autoSaveReducer(state, event)), 1500);
  saver.edit("typed just now");
  disconnect();
  await vi.advanceTimersByTimeAsync(0);
  expect(save).toHaveBeenCalledWith("typed just now");
  expect(state.status).toBe("saved");
});

test("a publish waits for the save before it, and a save made meanwhile waits for the publish", async () => {
  const order: string[] = [];
  let finishSave: (value: ActionResult<{ updated_at: string }>) => void = () => {};
  const save = vi
    .fn<Save>()
    .mockImplementationOnce((value) => (order.push(`save ${value}`), new Promise((resolve) => (finishSave = resolve))))
    .mockImplementation(async (value) => (order.push(`save ${value}`), saved));
  const { saver } = harness(save);
  saver.edit("a");
  await vi.advanceTimersByTimeAsync(1500); // "a" on its way
  let finishPublish: () => void = () => {};
  const published = saver.enqueue(() => (order.push("publish"), new Promise<void>((resolve) => (finishPublish = resolve))));
  saver.edit("ab");
  await vi.advanceTimersByTimeAsync(1500);
  expect(order).toEqual(["save a"]);
  finishSave(saved);
  await vi.advanceTimersByTimeAsync(0);
  expect(order).toEqual(["save a", "publish"]);
  finishPublish();
  await published;
  await vi.advanceTimersByTimeAsync(0);
  expect(order).toEqual(["save a", "publish", "save ab"]);
});

// A document with one capture listener, and a click on a link.
function page(href = "http://localhost:3100/clients/7/workflows/5") {
  let listener: ((event: MouseEvent) => void) | null = null;
  const doc = {
    addEventListener: (_type: string, fn: (event: MouseEvent) => void, capture: boolean) => capture && (listener = fn),
    removeEventListener: () => (listener = null),
  } as unknown as Document;
  const click = (to: string, extra: Partial<MouseEvent> = {}, attrs: { target?: string; download?: boolean; stay?: boolean } = {}) => {
    const link = { href: new URL(to, href).href, target: attrs.target ?? "", hasAttribute: (name: string) => (name === "download" && !!attrs.download) || (name === "data-stay" && !!attrs.stay) };
    const event = { defaultPrevented: false, button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target: { closest: () => link }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...extra };
    listener?.(event as unknown as MouseEvent);
    return event;
  };
  return { doc, here: { href }, click, listening: () => listener !== null };
}

test("leaving while an edit is not saved asks first; refusing stays on the page", () => {
  const { doc, here, click, listening } = page();
  const ask = vi.fn(() => false);
  const unguard = guardLinks(doc, here, ask);
  const refused = click("/clients/7/workflows");
  expect(ask).toHaveBeenCalledTimes(1);
  expect(refused.preventDefault).toHaveBeenCalled();
  expect(refused.stopPropagation).toHaveBeenCalled();
  ask.mockReturnValue(true);
  const left = click("/clients/7/workflows");
  expect(left.preventDefault).not.toHaveBeenCalled();
  // a place on this page, a new tab, a download, another site or a modifier key is not leaving the builder
  ask.mockClear();
  click("#step-n_task0001");
  click("/clients/7", {}, { target: "_blank" });
  click("/clients/7", {}, { download: true });
  click("https://example.com/");
  click("/clients/7", { ctrlKey: true });
  // the builder's own tabs (Build, Settings, Versions) change what it shows, not the page (Task 95e)
  click("/clients/7/workflows/9?tab=settings", {}, { stay: true });
  expect(ask).not.toHaveBeenCalled();
  unguard();
  expect(listening()).toBe(false);
});
