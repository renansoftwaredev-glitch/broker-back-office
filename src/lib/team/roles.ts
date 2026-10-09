// The team roles, on their own so browser code can use them without src/lib/team/users.ts (the invite path) in its bundle.
export type Role = "owner" | "admin" | "staff";
/** Strongest first. */
export const ROLES: readonly Role[] = ["owner", "admin", "staff"];
