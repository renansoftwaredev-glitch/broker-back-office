// Task R6c-3 (the plan's job table: release, at each run's window opening): approved leads into their run's sequence, up to the day's room
// (src/lib/outreach/release.ts; outbound_release).
import { releaseDue, releaseLeads } from "../release";
import type { Job } from "./index";

export const releaseJob: Job = {
  due: async (now) => releaseDue(now),
  run: async (admin, now) => ({ released: await releaseLeads(admin, now) }),
};
