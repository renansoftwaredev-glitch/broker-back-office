import { expect, it } from "vitest";
import { superuserQuery } from "./db";

// Broker P0 Task 2: the broker product has no grants, so none of the grants jobs stays scheduled.
it("schedules no grants job", () => {
  const names = (superuserQuery("select jobname from cron.job order by jobname") as { jobname: string }[]).map((r) => r.jobname);
  expect(names.filter((n) => n.startsWith("grants-"))).toEqual([]);
});
