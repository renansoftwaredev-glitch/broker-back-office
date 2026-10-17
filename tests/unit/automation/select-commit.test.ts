import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { selectCommitHandlers } from "@/components/workflow-folders";

// C66 (Task 92-10a): a select that goes somewhere goes on a pick at once, but a change made by an arrow key on a closed select (Windows and
// Linux send a change on each press) waits for Enter or for focus to leave. Fix round 1 (M2): an arrow that only opens the menu (macOS)
// does not hold back the pick made in the menu.
const select = { value: "12" } as HTMLSelectElement;
const key = (k: string) => ({ key: k, altKey: false, currentTarget: select, preventDefault: vi.fn() });
const picked = { currentTarget: select };
let commit: ReturnType<typeof vi.fn<(select: HTMLSelectElement) => void>>;
let on: ReturnType<typeof selectCommitHandlers>;
beforeEach(() => {
  vi.useFakeTimers();
  commit = vi.fn<(select: HTMLSelectElement) => void>();
  on = selectCommitHandlers({ keyed: false, waiting: false }, commit);
});
afterEach(() => vi.useRealTimers());

test("a pick with the pointer goes at once", () => {
  on.onChange(picked);
  expect(commit).toHaveBeenCalledTimes(1);
});

test("arrow keys that change a closed select wait; Enter goes, once", () => {
  for (let i = 0; i < 2; i++) {
    on.onKeyDown(key("ArrowDown"));
    on.onChange(picked); // in the same task as the key (Windows, Linux)
    vi.runAllTimers();
  }
  expect(commit).not.toHaveBeenCalled();
  const enter = key("Enter");
  on.onKeyDown(enter);
  expect(enter.preventDefault).toHaveBeenCalled();
  expect(commit).toHaveBeenCalledTimes(1);
  on.onKeyDown(key("Enter")); // nothing waits any more
  expect(commit).toHaveBeenCalledTimes(1);
});

test("leaving the select goes to the choice a key made; Enter with nothing waiting does nothing", () => {
  const enter = key("Enter");
  on.onKeyDown(enter);
  expect(enter.preventDefault).not.toHaveBeenCalled();
  on.onKeyDown(key("End"));
  on.onChange(picked);
  on.onBlur(picked);
  expect(commit).toHaveBeenCalledTimes(1);
  on.onBlur(picked);
  expect(commit).toHaveBeenCalledTimes(1);
});

test("an arrow that only opens the menu (macOS) does not hold back the pick made in it, by click or by Enter", () => {
  on.onKeyDown(key("ArrowDown")); // opens the menu; no change
  vi.runAllTimers();
  on.onChange(picked); // the pick in the menu, a later task
  expect(commit).toHaveBeenCalledTimes(1);
  // and a pointer pick after arrows that did change it (Windows) goes at once too
  on.onKeyDown(key("ArrowDown"));
  on.onChange(picked);
  vi.runAllTimers();
  on.onChange(picked);
  expect(commit).toHaveBeenCalledTimes(2);
});
