import { expect, test } from "vitest";
import { galleryFrom } from "@/lib/automation/gallery";
import { GOALS, templateGoal } from "@/lib/automation/goals";
import { loadAllPacks } from "@/lib/packs/load";

// Task 95c: every ready-made workflow in the pack files has a goal, a title and a sentence led by its "When …" part, in plain words.
test("every template of the packs has its goal and words on the start page", () => {
  const templates = galleryFrom(loadAllPacks().map((pack) => ({ key: pack.key, name: pack.name, definition: pack })));
  expect(templates.length).toBeGreaterThan(0);
  for (const template of templates) {
    const words = templateGoal(template.key);
    expect(words, template.key).not.toBeNull();
    expect(GOALS).toContain(words!.goal);
    expect(words!.when, template.key).toMatch(/^(When |Every )/);
    expect(words!.rest, template.key).toMatch(/^, .+\.$/);
    expect(`${words!.title} ${words!.when}${words!.rest}`, template.key).not.toMatch(/\b[a-z]+_[a-z_]+\b|GHL|GoHighLevel|\bAI\b/);
  }
  expect(templateGoal("not_a_template")).toBeNull();
});
