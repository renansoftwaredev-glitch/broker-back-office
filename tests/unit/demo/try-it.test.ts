// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// Task DS-3 fix round 2 (EN825 N1): the Try it screen in a DOM, its server actions mocked. The "Writing the summary." status lives in one
// element that is always on the page (a live region born with its text is often not read out), and focus never drops to the page: Try again
// moves it to the "Chat ended" heading before the button goes, and a failed End puts it back in the line box.
const actions = vi.hoisted(() => ({ openDemoChat: vi.fn(), startDemoChat: vi.fn(), sayDemoLine: vi.fn(), endDemoChat: vi.fn() }));
vi.mock("@/lib/actions/demo-chat", () => actions);
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { TryIt } from "@/components/demo/try-it";
import { DEMO_WORDS } from "@/lib/demo/words";

let root: Root | null = null;
const status = () => document.getElementById("chat-status");
const box = () => document.getElementById("text") as HTMLInputElement | null;
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === name) ?? null;
// a promise the test settles itself: an action still running
function held<T>() {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((resolve) => (settle = resolve));
  return { promise, settle };
}

beforeEach(() => {
  // a chat to resume, so the line box is on screen at once
  actions.openDemoChat.mockResolvedValue({ ok: true, data: { session: "s-1", gen: 1, lines: [{ who: "receptionist", text: "How can I help?" }] } });
  actions.sayDemoLine.mockResolvedValue({ ok: true, data: { said: ["Leave the building."], cards: [{ kind: "gas" }], ended: true } });
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.clearAllMocks();
});

async function open() {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(TryIt, { prospectId: 7, business: "Comfort Air", textBack: "Sorry we missed your call." })));
}
async function send(text: string) {
  await act(async () => {
    box()!.value = text;
    (box()!.form as HTMLFormElement).requestSubmit();
  });
}

test("one status element is on the page from the start; it says the summary is being written while the panel comes", async () => {
  await open();
  const region = status();
  expect(region?.getAttribute("role")).toBe("status");
  expect(region?.textContent).toBe("");
  const panel = held<unknown>();
  actions.endDemoChat.mockReturnValue(panel.promise);
  await send("I smell gas");
  expect(status()).toBe(region); // the same element, so its new words are read out
  expect(region?.textContent).toBe(DEMO_WORDS.after.writing);
  expect(document.activeElement?.textContent).toBe(DEMO_WORDS.after.title);
  await act(async () => panel.settle({ ok: false, error: "Could not reach the server." }));
  expect(region?.textContent).toBe("");
});

test("Try again moves focus to the Chat ended heading before its button goes", async () => {
  await open();
  actions.endDemoChat.mockResolvedValueOnce({ ok: false, error: "Could not end the chat. Please try again." });
  await send("I smell gas");
  const again = button(DEMO_WORDS.after.retry);
  expect(again).not.toBeNull();
  again!.focus();
  const panel = held<unknown>();
  actions.endDemoChat.mockReturnValueOnce(panel.promise);
  await act(async () => again!.click());
  expect(button(DEMO_WORDS.after.retry)).toBeNull();
  expect(document.activeElement?.id).toBe("closing-title");
  expect(status()?.textContent).toBe(DEMO_WORDS.after.writing);
  await act(async () => panel.settle({ ok: false, error: "Could not end the chat. Please try again." }));
});

// DS-7 (C538): New chat started at once as "Demo caller"; it goes back to the start form, focus in the first-name field
test("New chat after Chat ended shows the start form with focus in the first-name field; the chat starts only on Start chat, with the name", async () => {
  await open();
  actions.endDemoChat.mockResolvedValueOnce({ ok: true, data: { contactPath: "/clients/1/contacts/2", summary: null, visit: null, task: null } });
  await send("I smell gas");
  const again = button(DEMO_WORDS.newChat);
  expect(again).not.toBeNull();
  await act(async () => again!.click());
  expect(actions.startDemoChat).not.toHaveBeenCalled();
  const name = document.getElementById("firstName") as HTMLInputElement | null;
  expect(name).not.toBeNull();
  expect(document.activeElement).toBe(name);
  expect(button(DEMO_WORDS.start)).not.toBeNull();
  expect(document.querySelector("[role=log]")).toBeNull(); // the ended chat's lines are gone with it
  actions.startDemoChat.mockResolvedValueOnce({ ok: true, data: { session: "s-2", gen: 1, lines: [{ who: "receptionist", text: "How can I help, Dana?" }] } });
  name!.value = "Dana";
  await act(async () => (name!.form as HTMLFormElement).requestSubmit());
  expect(actions.startDemoChat).toHaveBeenCalledWith({ prospectId: 7, firstName: "Dana" });
  expect(document.activeElement).toBe(box());
});

test("an End that fails puts the chat back with focus in the line box", async () => {
  await open();
  actions.endDemoChat.mockResolvedValueOnce({ ok: false, error: "Could not end the chat. Please try again." });
  const end = button(DEMO_WORDS.end);
  end!.focus();
  await act(async () => end!.click());
  expect(box()).not.toBeNull();
  expect(document.activeElement).toBe(box());
});
