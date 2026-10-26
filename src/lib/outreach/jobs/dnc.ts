// Task R6a-6 (spec "Phone rules"; EN428 C13): the do-not-call list's age. Lists come in when an owner uploads them (Settings, Phone
// numbers); call_start refuses a sales call whose area code has no list from the last 31 days (OB022) on its own. This job tells Trifecta's
// owners before that happens: once an hour [A] dnc_check finds the lists that stop counting within 3 days and those that have, and adds
// each owner's alert once per list (its key holds the list's download date), so looking every hour tells nobody twice.
import { DbError } from "@/lib/automation/errors";
import type { Job, JobReport } from "./index";

export const dncJob: Job = {
  due: async (now) => now.getUTCMinutes() === 5,
  run: async (admin) => {
    const { data, error } = await admin.rpc("dnc_check", {});
    if (error) throw new DbError("check the do-not-call lists", error.code);
    return data as JobReport;
  },
};
