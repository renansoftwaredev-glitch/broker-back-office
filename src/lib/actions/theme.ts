"use server";

import { cookies } from "next/headers";
import { z } from "zod";

const themeSchema = z.enum(["light", "dark"]);

// Remembers the theme in a cookie that the root layout's theme script reads before the first paint (Task QF-4, QA-2 P9), so not HttpOnly: it
// holds "light" or "dark" only, nothing secret. Anything but "light" or "dark" is ignored, so the cookie never holds another value.
export async function setTheme(theme: "light" | "dark"): Promise<void> {
  const parsed = themeSchema.safeParse(theme);
  if (!parsed.success) return;
  (await cookies()).set("theme", parsed.data, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    httpOnly: false,
    secure: process.env.NODE_ENV === "production",
  });
}
