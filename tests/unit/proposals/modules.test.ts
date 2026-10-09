import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { loadAllPacks } from "@/lib/packs/load";
import { isLive, MODULE_KEYS, MODULES, moduleStatusText, TEXT_BACK, TEXT_BACK_CLEARED } from "@/lib/proposals/modules";

test("the nine module keys are exactly the ones the packs use", () => {
  const used = new Set(loadAllPacks().flatMap((p) => Object.values(p.extensions.modules as Record<string, string[]>).flat()));
  expect([...used].sort()).toEqual([...MODULE_KEYS].sort());
});

test("only crm is live at the start, delivered by Trifecta", () => {
  expect(MODULE_KEYS.filter((k) => MODULES[k].status === "live")).toEqual(["crm"]);
  expect(MODULES.crm.delivered_on).toBe("trifecta");
});

test("every live module's evidence exists: a file under src/, or a heading of delivery-stack.md for the managed stack", () => {
  for (const key of MODULE_KEYS) {
    const m = MODULES[key];
    if (m.status === "planned") {
      expect([m.delivered_on, m.evidence], key).toEqual([null, null]);
      continue;
    }
    const [path, heading] = m.evidence!.split("#");
    expect(existsSync(path!), `${key}: ${path}`).toBe(true);
    if (m.delivered_on === "managed_stack") {
      expect(path).toBe("docs/offers/starter/delivery-stack.md");
      expect(readFileSync(path!, "utf8").split(/\r?\n/)).toContain(`## ${heading}`);
    } else expect(path!.startsWith("src/"), key).toBe(true);
  }
});

test("text-back is not cleared, and the pattern catches its spellings", () => {
  expect(TEXT_BACK_CLEARED).toBe(false);
  for (const s of ["text-back", "Text back", "texted back", "textback"]) expect(TEXT_BACK.test(s), s).toBe(true);
  expect(TEXT_BACK.test("web-form text replies go out")).toBe(false);
});

test("status words", () => {
  expect(moduleStatusText(MODULES.crm)).toBe("Live");
  expect(moduleStatusText({ ...MODULES.inbox, status: "live", delivered_on: "managed_stack" })).toBe("Live (managed stack)");
  expect(moduleStatusText(MODULES.ai_agents)).toBe("Coming with the AI receptionist (#3)");
});

test("isLive needs at least one key and every key live", () => {
  expect(isLive(MODULES, ["crm"])).toBe(true);
  expect(isLive(MODULES, ["crm", "inbox"])).toBe(false);
  expect(isLive(MODULES, ["inbox"])).toBe(false);
  expect(isLive(MODULES, [])).toBe(false);
});
