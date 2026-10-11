import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type AutoSaveState, autoSaveReducer, CONFLICT_MESSAGE, createAutoSaver, initialAutoSave } from "@/components/use-auto-save";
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
