// A stand-in for the service-role Supabase client in the team tests (inviteToAgency here, Task 24's team actions later).
// It keeps a small user list: createUser adds to it, deleteUser removes from it, listUsers returns it, so a second invite in the same
// test sees the account the first one made; getUserById finds one of them (an unknown id is Auth's user_not_found).
// auth.admin.listUsers, getUserById, createUser, deleteUser, inviteUserByEmail, rpc and from are vi.fns;
// `calls` lists every call, oldest first, as { name, args }. A `from(table)` query is listed when it runs, with its chained parts:
// { name: "from", args: [table, ["select", ...], ["eq", ...], ...] }. By default it finds the membership that the last
// add_agency_member call was about (one row, { agency_id }), or none before any such call.
// Program a result with `next(name, result)` (used once, in order; the defaults apply afterwards). Do not use mockResolvedValueOnce on
// these fns: it replaces the implementation for that call, which keeps the call out of `calls`.
import type { SupabaseClient } from "@supabase/supabase-js";
import { vi } from "vitest";
import type { Database } from "@/lib/database.types";

export type FakeUser = { id: string; email: string; email_confirmed_at: string | null };
type Failure = { code?: string; message?: string; status?: number };
type Result = { data: unknown; error: Failure | null };
type Name = "listUsers" | "getUserById" | "createUser" | "deleteUser" | "inviteUserByEmail" | "rpc" | "from";

export function fakeAdmin(users: FakeUser[] = []) {
  const calls: { name: Name; args: unknown[] }[] = [];
  const queued: Partial<Record<Name, Result[]>> = {};

  // Records the call, then returns the next programmed result for `name`, or the default.
  const fn = (name: Name, fallback: (...args: never[]) => Result) =>
    vi.fn(async (...args: unknown[]) => {
      calls.push({ name, args });
      return queued[name]?.shift() ?? fallback(...(args as never[]));
    });

  const listUsers = fn("listUsers", () => ({ data: { users: users.map((u) => ({ ...u })) }, error: null }));
  const getUserById = fn("getUserById", (id: string) => {
    const user = users.find((u) => u.id === id);
    return user ? { data: { user: { ...user } }, error: null } : { data: { user: null }, error: { code: "user_not_found", message: "User not found", status: 404 } };
  });
  const createUser = fn("createUser", ({ email }: { email: string }) => {
    const user = { id: "new", email, email_confirmed_at: null };
    users.push(user);
    return { data: { user }, error: null };
  });
  const deleteUser = fn("deleteUser", (id: string) => {
    const at = users.findIndex((u) => u.id === id);
    if (at >= 0) users.splice(at, 1);
    return { data: { user: null }, error: null };
  });
  const inviteUserByEmail = fn("inviteUserByEmail", (email: string) => ({ data: { user: users.find((u) => u.email === email) ?? null }, error: null }));
  const rpc = fn("rpc", () => ({ data: 9, error: null }));
  const from = vi.fn((table: string) => {
    const parts: unknown[][] = [];
    const query = {
      select: (...args: unknown[]) => (parts.push(["select", ...args]), query),
      eq: (...args: unknown[]) => (parts.push(["eq", ...args]), query),
      then: (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) => {
        calls.push({ name: "from", args: [table, ...parts] });
        const added = [...calls].reverse().find((c) => c.name === "rpc")?.args[1] as { p_agency_id: number } | undefined;
        const fallback = { data: added ? [{ agency_id: added.p_agency_id }] : [], error: null };
        return Promise.resolve(queued.from?.shift() ?? fallback).then(resolve, reject);
      },
    };
    return query;
  });

  const client = { auth: { admin: { listUsers, getUserById, createUser, deleteUser, inviteUserByEmail } }, rpc, from } as unknown as SupabaseClient<Database>;
  return {
    client,
    calls,
    users,
    fns: { listUsers, getUserById, createUser, deleteUser, inviteUserByEmail, rpc, from },
    /** The next call to `name` returns `result` (queued in order). */
    next(name: Name, result: Result) {
      (queued[name] ??= []).push(result);
    },
  };
}
