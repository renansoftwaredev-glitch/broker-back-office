import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, test } from "vitest";
import type { Database } from "@/lib/database.types";
import { usersById } from "@/lib/team/users";

// An admin client whose getUserById answers after a tick, counting how many calls are in flight at once. `failure` decides an id's error.
function admin(failure: (id: string) => { code?: string; status?: number; message?: string } | null = () => null) {
  const seen = { calls: [] as string[], inFlight: 0, most: 0 };
  const getUserById = async (id: string) => {
    seen.calls.push(id);
    seen.most = Math.max(seen.most, ++seen.inFlight);
    await new Promise((resolve) => setTimeout(resolve, 1));
    seen.inFlight--;
    const error = failure(id);
    return error ? { data: { user: null }, error } : { data: { user: { id, email: `${id}@example.com` } }, error: null };
  };
  return { db: { auth: { admin: { getUserById } } } as unknown as SupabaseClient<Database>, seen };
}

test("one getUserById per distinct id, at most 10 in flight at once", async () => {
  const ids = Array.from({ length: 25 }, (_, i) => `user-${i}`);
  const { db, seen } = admin();
  const found = await usersById(db, [...ids, "user-3"]); // a repeated id is asked once
  expect(seen.calls.sort()).toEqual([...ids].sort());
  expect(seen.most).toBe(10);
  expect([...found.keys()].sort()).toEqual([...ids].sort());
  expect(found.get("user-7")?.email).toBe("user-7@example.com");
});

test("an id with no account is left out, by Auth's code or by a 404 status alone; any other failure throws", async () => {
  const gone = admin((id) => (id === "a" ? { code: "user_not_found", status: 404 } : id === "b" ? { status: 404, message: "Not Found" } : null));
  expect([...(await usersById(gone.db, ["a", "b", "c"])).keys()]).toEqual(["c"]);
  const broken = admin((id) => (id === "b" ? { code: "unexpected_failure", status: 500 } : null));
  await expect(usersById(broken.db, ["a", "b", "c"])).rejects.toMatchObject({ status: 500 });
});

test("no ids, no calls", async () => {
  const { db, seen } = admin();
  expect((await usersById(db, [])).size).toBe(0);
  expect(seen.calls).toEqual([]);
});
