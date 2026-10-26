// Task R6b-2 (EN428 C3): ai_draft's outreach mode. A reply draft is written from its instructions as before; an outreach draft is the
// lead's prospecting email for one step of the sequence (step 1 sends the first email approved with the lead; steps 2 and 3 are drafted
// and checked), so it takes a step and no instructions.
import { describe, expect, it } from "vitest";
import { actionSpec } from "@/lib/automation/catalog";

const spec = actionSpec("ai_draft")!;
const parse = (params: unknown) => spec.params.safeParse(params);

describe("ai_draft", () => {
  it("accepts mode outreach with a step from 1 to 3; no mode is a reply, as every stored draft step reads", () => {
    expect(parse({ name: "second", mode: "outreach", step: 2 }).success).toBe(true);
    expect(parse({ name: "first", mode: "outreach", step: 1 }).data).toEqual({ name: "first", mode: "outreach", step: 1, inputs: [], model: "default" });
    expect(parse({ name: "reply", instructions: "Thank them" }).data).toEqual({ name: "reply", instructions: "Thank them", inputs: [], model: "default" });
    expect(parse({ name: "reply", mode: "reply", instructions: "Thank them" }).success).toBe(true);
  });

  it("refuses an outreach draft with no step, a step out of range or instructions, and a reply draft with no instructions or a step", () => {
    for (const params of [
      { name: "second", mode: "outreach" },
      { name: "second", mode: "outreach", step: 0 },
      { name: "second", mode: "outreach", step: 4 },
      { name: "second", mode: "outreach", step: 2, instructions: "Write it" },
      { name: "reply" },
      { name: "reply", instructions: "Thank them", step: 2 },
      { name: "reply", instructions: "Thank them", mode: "other" },
    ]) {
      expect(parse(params).success, JSON.stringify(params)).toBe(false);
    }
  });

  it("says what an outreach step does in plain words", () => {
    const words = (params: unknown) => spec.describe(spec.params.parse(params) as never, undefined);
    expect(words({ name: "first", mode: "outreach", step: 1 })).toBe('Send the first email approved with the lead, as "first"');
    expect(words({ name: "second", mode: "outreach", step: 2 })).toBe('Write and check prospecting email 2 as "second" for a person to approve');
    expect(words({ name: "reply", instructions: "Thank them" })).toBe('Draft "reply" for a person to approve');
  });
});
