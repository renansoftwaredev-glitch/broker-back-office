import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { aiLimitWords, pausedWords, reserveCents, spendWords } from "@/components/grants/ai-limit-notice";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { JOB_OFF_WORDS } from "@/lib/ai/activity-words";

// Phase 3 Task 16 (spec §6.7, §14, §16.2): what a person reads when research would pass the client account's monthly AI limit. Dollar figures
// and the Raise limit link are for owners and admins only; staff are told to ask one, with no figure.
test("staff read no figure and get no link", () => {
  for (const reserve of [150, null]) {
    const words = aiLimitWords("staff", reserve, 7);
    expect(words).toEqual({ text: "This month's AI limit would be passed. Ask an owner or admin.", link: null });
    expect(words.text).not.toContain("$");
  }
});

test("owners and admins read the reserve figure and get the Raise limit link to the client's settings", () => {
  for (const role of ["owner", "admin"] as const) {
    const words = aiLimitWords(role, 150, 7);
    expect(words.text).toContain("$1.50");
    expect(words.text).toBe("Research needs about $1.50 more than this month's AI limit allows. Raise the limit to go on.");
    expect(words.link).toEqual({ label: "Raise limit", href: "/clients/7/settings/connections" });
  }
  expect(aiLimitWords("owner", 123_456, 7).text).toContain("$1,234.56");
});

test("with no reserve figure (the limit is already reached), owners and admins read the limit's own words, with the link", () => {
  expect(aiLimitWords("admin", null, 7)).toEqual({
    text: "This client account has reached its monthly AI limit. An owner or admin can raise it in Settings.",
    link: { label: "Raise limit", href: "/clients/7/settings/connections" },
  });
});

// Task 26 carry 6 (spec §6.7, §15.1): the yes asked before research spends. Owners and admins read the worst-case reserve in dollars; staff
// read that it uses part of the allowance, with no figure.
test("before research starts, staff read no figure and owners and admins read the worst-case reserve", () => {
  expect(spendWords("staff", 1_234)).toBe("This will use part of this month's AI allowance. Continue?");
  expect(spendWords("staff", null)).toBe("This will use part of this month's AI allowance. Continue?");
  for (const role of ["owner", "admin"] as const) {
    // fix round 2 (ruling T26-c): the figure says what it covers, and never promises zero (a document the funder changed is read again)
    // Task 28c (task-26-rereview.md N-6): a call with no answer is billed at its most and retried at most twice, and the words say so
    expect(spendWords(role, 1_234)).toBe("Up to $12.34 to read the documents as we last stored them. If the funder has changed a document, reading the new version costs more. The monthly limit is checked before every step. A step that gets no answer is retried at most twice.");
    expect(spendWords(role, 0)).toBe("Nothing new to read in the documents as we last stored them. If the funder has changed a document, reading it uses part of this month's allowance.");
    // Refresh analysis reads no document: one analysis call, at its most
    expect(spendWords(role, 1_234, true)).toBe("This may use up to $12.34 of this month's AI allowance. Continue?");
  }
});

test("a reserve in microcents is whole cents, rounded up", () => {
  expect(reserveCents(0)).toBe(0);
  expect(reserveCents(1)).toBe(1);
  expect(reserveCents(1_000_000)).toBe(1);
  expect(reserveCents(1_000_001)).toBe(2);
});

// Task 26 carry 7 (spec §6.7, §16.2): research that stopped at the limit says so on the page, with the next step for those who can take it
test("research paused at the limit: owners and admins get the next step and the link, staff get neither link nor figure", () => {
  for (const role of ["owner", "admin"] as const) {
    expect(pausedWords(role, 7)).toEqual({
      text: "Research paused at this client account's monthly AI limit. Raise the limit, then start the research again.",
      link: { label: "Raise limit", href: "/clients/7/settings/connections" },
    });
  }
  expect(pausedWords("staff", 7)).toEqual({ text: "Research paused at this client account's monthly AI limit. Ask an owner or admin to raise it.", link: null });
});

// FR-5 (merge review M-1): a document read or a brief stopped while AI, or its Grants job, is off says so in the app's own words, which name
// who can turn it back on (CODE_MESSAGES.AI001, JOB_OFF_WORDS); the database writes the same sentences
test("the database's AI-off notices are the app's words", () => {
  const sql = readFileSync("supabase/migrations/20261124000211_grants_ai_off_words.sql", "utf8").replaceAll("''", "'");
  for (const words of [CODE_MESSAGES.AI001, JOB_OFF_WORDS.AI_JOB_OFF_GRANTS]) {
    expect(sql).toContain(`' was not read. ${words}'`); // grant_extraction_status
    expect(sql).toContain(`'. ${words}'`); // grant_brief_fail
  }
});
