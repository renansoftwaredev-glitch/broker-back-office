// A stand-in for the service-role Supabase client in the team tests (inviteToAgency here, Task 24's team actions later).
// It keeps a small user list: createUser adds to it, deleteUser removes from it, listUsers returns it, so a second invite in the same
// test sees the account the first one made. auth.admin.listUsers, createUser, deleteUser, inviteUserByEmail and rpc are vi.fns;
// `calls` lists every call, oldest first, as { name, args }.
// Program a result with `next(name, result)` (used once, in order; the defaults apply afterwards). Do not use mockResolvedValueOnce on
// these fns: it replaces the implementation for that call, which keeps the call out of `calls`.
import type { SupabaseClient } from "@supabase/supabase-js";
import { vi } from "vitest";
import type { Database } from "@/lib/database.types";

export type FakeUser = { id: string; email: string; email_confirmed_at: string | null };
type Failure = { code?: string; message?: string; status?: number };
type Result = { data: unknown; error: Failure | null };
type Name = "listUsers" | "createUser" | "deleteUser" | "inviteUserByEmail" | "rpc";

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

  const client = { auth: { admin: { listUsers, createUser, deleteUser, inviteUserByEmail } }, rpc } as unknown as SupabaseClient<Database>;
  return {
    client,
    calls,
    users,
    fns: { listUsers, createUser, deleteUser, inviteUserByEmail, rpc },
    /** The next call to `name` returns `result` (queued in order). */
    next(name: Name, result: Result) {
      (queued[name] ??= []).push(result);
    },
  };
}
