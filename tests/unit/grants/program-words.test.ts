// Phase 3 Task 50 (spec §15.8, §16.2): a flagged program's words name what its page newly says, and a watched page's last check reads in words.
import { expect, it } from "vitest";
import { approveOff, flagWords, watchCheckWords } from "@/lib/grants/program-words";

it("names the status words a page newly says in place of status_word's words, and keeps the other flags' words", () => {
  expect(flagWords(["status_word"])).toBe("its status words changed");
  expect(flagWords(["status_word", "date_changed"], ["funds exhausted"])).toBe('the page now says "funds exhausted", its dates changed');
  expect(flagWords(["status_word"], ["closed", "paused"])).toBe('the page now says "closed" and "paused"');
  expect(flagWords(["not_found"], ["closed"])).toBe("it could not be found"); // words of an older status flag are not shown without it
});

it("says what a check read and found, or why it read nothing", () => {
  expect(watchCheckWords(null)).toBe("Not checked yet");
  expect(watchCheckWords({ read: true, flags: [], errorCode: null, httpStatus: 200 })).toBe("Read: nothing changed");
  expect(watchCheckWords({ read: true, flags: ["redirect"], errorCode: null, httpStatus: 200 })).toBe("Read: it now leads to another page");
  expect(watchCheckWords({ read: false, flags: ["robots_disallow"], errorCode: "robots_disallow", httpStatus: null }))
    .toBe("Not read: its site's robots file does not allow automatic checks");
  expect(watchCheckWords({ read: false, flags: ["not_found"], errorCode: "http_404", httpStatus: 404 })).toBe("Not read: it could not be found");
  // Task 50 fix round 1 (M-3): a terms refusal reads as a robots one
  expect(watchCheckWords({ read: false, flags: [], errorCode: "blocked_terms", httpStatus: null })).toBe("Not read: its site's terms do not allow automatic checks");
  expect(watchCheckWords({ read: false, flags: [], errorCode: "http_503", httpStatus: 503 })).toBe("Not read: the page answered 503");
  expect(watchCheckWords({ read: false, flags: [], errorCode: "timeout", httpStatus: null })).toBe("Not read: error timeout");
});

// FR-3 (L26): a grant entered by hand and marked Open or Upcoming is approved only once staff record its check (the database refuses it with
// GR039 or GR056), so Review shows Approve off, with why
it("turns Approve off, with why, for an Open or Upcoming grant with no check recorded", () => {
  expect(approveOff("open")).toBe("Approve opens once staff record a check of its official page.");
  expect(approveOff("upcoming")).toBe("Approve opens once staff record a check of its official page.");
  expect(approveOff("closed")).toBeNull();
  expect(approveOff(null)).toBeNull();
});
