"use server";

import { cookies } from "next/headers";
import { z } from "zod";
import { gettingStartedCookie } from "@/lib/home/checklist";
import { attempt, begin, recordId } from "./common";
import type { ActionResult } from "./result";

// The app shell's one preference (Task 96d): Getting started hidden or shown. Its reads are served by POST /api/shell (src/lib/shell-reads.ts), not by server actions.

const clientOnly = z.object({ clientId: recordId() });
const HIDE_DAYS = 90;

/** "Hide for now" on a client's Getting started card: for this user and this client only, in a cookie (no table in v1). */
export async function hideGettingStarted(clientId: number): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, userId } = await begin(clientOnly, { clientId });
    (await cookies()).set(gettingStartedCookie(data.clientId), userId, {
      path: "/",
      maxAge: 60 * 60 * 24 * HIDE_DAYS,
      sameSite: "lax",
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
    });
    return { ok: true, data: null };
  });
}

/** "Show the checklist" (review M8): brings a hidden Getting started card back for this user and client. */
export async function showGettingStarted(clientId: number): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data } = await begin(clientOnly, { clientId });
    (await cookies()).delete(gettingStartedCookie(data.clientId));
    return { ok: true, data: null };
  });
}
