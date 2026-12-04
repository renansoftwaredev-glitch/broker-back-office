import { expect, it } from "vitest";
import { parsePublishArgs } from "../../../scripts/publish-fee-agreement";

// Broker P0 Task 12: the setup script's flags, checked before anything reaches the database.
const OK = ["--company", "Acme Funding LLC", "--fee-percent", "12.5", "--due-days", "2", "--late-dollars", "25", "--late-max-days", "100", "--non-circumvention-days", "120"];

it("reads the company and the numbers", () => {
  expect(parsePublishArgs(OK)).toEqual({
    company: "Acme Funding LLC", feePercent: 12.5, dueBusinessDays: 2, lateDollarsPerBusinessDay: 25, lateMaxBusinessDays: 100, nonCircumventionDays: 120,
  });
});

it("refuses a missing, fractional or out-of-range number, and a missing or odd company", () => {
  const without = (flag: string) => OK.filter((_, i) => OK[i] !== flag && OK[i - 1] !== flag);
  expect(() => parsePublishArgs(without("--due-days"))).toThrow("--due-days needs a whole number from 1 to 30");
  expect(() => parsePublishArgs([...without("--due-days"), "--due-days", "2.5"])).toThrow("--due-days");
  expect(() => parsePublishArgs([...without("--fee-percent"), "--fee-percent", "0"])).toThrow("--fee-percent");
  expect(() => parsePublishArgs([...without("--late-max-days"), "--late-max-days", "400"])).toThrow("--late-max-days");
  expect(() => parsePublishArgs(without("--company"))).toThrow("--company");
  expect(() => parsePublishArgs([...without("--company"), "--company", "Acme {company}"])).toThrow("--company");
  expect(() => parsePublishArgs([...OK, "--surprise", "1"])).toThrow();
});

// Final review, Important 5: the non-circumvention watch runs 120 days (funding_watches, a check on ends_on), so the agreement says 120
it("takes only the 120 non-circumvention days the watch runs", () => {
  const without = OK.slice(0, -2);
  expect(() => parsePublishArgs([...without, "--non-circumvention-days", "90"])).toThrow("--non-circumvention-days is 120 in this version");
  expect(parsePublishArgs(OK).nonCircumventionDays).toBe(120);
});
