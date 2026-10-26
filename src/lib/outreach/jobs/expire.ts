// Task R6a-5 (spec "Retention and clean-up"; the plan's job table: daily 03:15 UTC [A]): leads never contacted are deleted 90 days [A] after
// they were found, with their facts and signals, and the company and light audit the finder created for them unless anything else points at
// the company (a contact, a deal, a full audit, another lead). Their seen keys stay, so the business is not offered again within the year;
// blocks are never deleted (outbound_expire).
// Fix round 1 (EN448, review m7): due every minute from 03:15 to 04:14 UTC (outbound_expire is idempotent and reads an index), and registered
// before find, so a late or missed minute, or find's 150 s, never skips a day.
import { DbError } from "@/lib/automation/errors";
import type { Job } from "./index";

export const expireJob: Job = {
  due: async (now) => {
    const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
    return minute >= 3 * 60 + 15 && minute < 4 * 60 + 15;
  },
  run: async (admin) => {
    const { data, error } = await admin.rpc("outbound_expire");
    if (error) throw new DbError("delete the expired leads", error.code);
    return { deleted: data ?? 0 };
  },
};
