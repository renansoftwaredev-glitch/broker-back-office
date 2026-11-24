import { expect, test } from "vitest";
import { MIN_TEXT_BOX, minTextWidth } from "@/lib/signing/fields";
import { DEFAULT_SIZES, fitBox, floorOf, nextZoom, placeAt, resizeBox } from "@/lib/signing/placing";
import { groupsOf, orderWords, rolesSchema, togetherOf } from "@/lib/signing/signers";

// Task ES-2b (item 2): click to place, resize handles and zoom keep every box inside its page and never under the ES-2a floors; (item 3)
// the signing groups from "signs at the same time as the signer before".
const LETTER = { width: 612, height: 792 };
const CARD = { width: 200, height: 100 }; // a small page, where a usual box would be under the floor

test("a click places the kind's usual box centred where it lands, inside the page", () => {
  const box = placeAt("signature", { x: 0.5, y: 0.5 }, LETTER);
  expect(box).toEqual({ x: 0.35, y: 0.47, w: DEFAULT_SIZES.signature[0], h: DEFAULT_SIZES.signature[1] });
  const corner = placeAt("text", { x: 0.99, y: 0.01 }, LETTER);
  expect(corner.x + corner.w).toBeLessThanOrEqual(1);
  expect(corner.y).toBe(0);
});

test("on a small page a placed box is raised to the floor the save checks", () => {
  const box = placeAt("name", { x: 0.5, y: 0.5 }, CARD);
  expect(box.w * CARD.width).toBeGreaterThanOrEqual(minTextWidth("name"));
  expect(box.h * CARD.height).toBeGreaterThanOrEqual(MIN_TEXT_BOX);
  // a checkbox has no floor beyond 1 % of the page
  expect(floorOf("checkbox", CARD)).toEqual({ w: 0.01, h: 0.01 });
});

test("a corner handle resizes from the opposite corner and stops at the floor", () => {
  const floor = floorOf("text", LETTER);
  const box = { x: 0.2, y: 0.2, w: 0.3, h: 0.05 };
  expect(resizeBox(box, "se", 0.1, 0.02, floor)).toEqual({ x: 0.2, y: 0.2, w: 0.4, h: 0.07 });
  const nw = resizeBox(box, "nw", 0.05, 0.01, floor);
  expect(nw.x + nw.w).toBeCloseTo(0.5, 5); // the right edge stays
  expect(nw.y + nw.h).toBeCloseTo(0.25, 5); // the bottom edge stays
  // dragged far past the box: it stops at the floor, never smaller, never flipped
  const squeezed = resizeBox(box, "se", -1, -1, floor);
  expect(squeezed.w * LETTER.width).toBeGreaterThanOrEqual(minTextWidth("text") - 1e-6);
  expect(squeezed.h * LETTER.height).toBeGreaterThanOrEqual(MIN_TEXT_BOX - 1e-6);
  expect(squeezed.x).toBe(0.2);
  const pulled = resizeBox(box, "nw", 1, 1, floor);
  expect(pulled.x + pulled.w).toBeCloseTo(0.5, 4);
  expect(pulled.h * LETTER.height).toBeGreaterThanOrEqual(MIN_TEXT_BOX - 1e-6);
  // and never past the page's edge
  expect(resizeBox(box, "se", 5, 5, floor)).toEqual({ x: 0.2, y: 0.2, w: 0.8, h: 0.8 });
  expect(resizeBox(box, "nw", -5, -5, floor)).toEqual({ x: 0, y: 0, w: 0.5, h: 0.25 });
});

test("a box is kept inside its page and rounded as stored", () => {
  expect(fitBox({ x: 0.95, y: -0.2, w: 0.123456789, h: 0.05 }, { w: 0.01, h: 0.01 })).toEqual({ x: 0.87654, y: 0, w: 0.12346, h: 0.05 });
});

test("zoom steps through 50 % to 200 % and stops at either end", () => {
  expect(nextZoom(1, 1)).toBe(1.25);
  expect(nextZoom(1, -1)).toBe(0.75);
  expect(nextZoom(2, 1)).toBe(2);
  expect(nextZoom(0.5, -1)).toBe(0.5);
});

test("signing groups from who signs at the same time as the signer before", () => {
  expect(groupsOf([false, false, false])).toEqual([1, 2, 3]); // one at a time
  expect(groupsOf([false, true, false])).toEqual([1, 1, 2]); // two owners, then the client
  expect(groupsOf([true, true])).toEqual([1, 1]); // the first's own tick means nothing
  expect(togetherOf([{ position: 2, group: 1 }, { position: 1, group: 1 }, { position: 3, group: 2 }])).toEqual([false, true, false]);
  expect(togetherOf([{ position: 1 }, { position: 2 }])).toEqual([false, false]);
  expect(orderWords([1, 1, 2])).toBe("Signer 1 and signer 2 sign at the same time, then signer 3 signs.");
  expect(orderWords([1, 2, 3])).toBeNull();
});

test("the roles take groups that start at 1 and follow the order", () => {
  const role = (position: number, group?: number) => ({ position, role: "Owner", signer: { name: `P${position}`, email: `p${position}@example.com` }, ...(group && { group }) });
  expect(rolesSchema.safeParse([role(1, 1), role(2, 1), role(3, 2)]).success).toBe(true);
  expect(rolesSchema.safeParse([role(1), role(2)]).success).toBe(true);
  for (const bad of [[role(1, 2), role(2, 2)], [role(1, 1), role(2, 3)], [role(1, 1), role(2, 2), role(3, 1)]]) {
    expect(rolesSchema.safeParse(bad).error?.issues.map((i) => i.message)).toContain("Number the signing groups 1, 2, 3 in the signers' order");
  }
});
