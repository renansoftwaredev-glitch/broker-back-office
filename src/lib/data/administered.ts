import { notFound } from "next/navigation";
import { getMemberRoles, type MemberRole } from "@/lib/data/load";

// The caller's memberships as owner or admin, owners first, for the Agency pages. A 404 when there are none: those pages are for owners
// and admins only (the database enforces the same rule).
export async function administeredAgencies(): Promise<MemberRole[]> {
  const mine = (await getMemberRoles()).filter((m) => m.role === "owner" || m.role === "admin");
  if (mine.length === 0) notFound();
  return [...mine.filter((m) => m.role === "owner"), ...mine.filter((m) => m.role === "admin")];
}
