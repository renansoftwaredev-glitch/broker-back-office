// Application Readiness, identifier `package` (spec §11.2): what the application needs and what is in hand.

export type PackageGroupKey = "facts" | "registrations" | "attachments" | "criteria" | "evidence_gaps" | "confirmations";
export type PackageInput = {
  groups: { key: PackageGroupKey; items: { label: string; inHand: boolean; href: string }[] }[];
  /** attachment rules with no document kind: listed under "Check by hand", outside the count */
  byHand: string[];
  profileApproved: boolean;
};

const BEFORE_PROFILE: readonly PackageGroupKey[] = ["facts", "registrations"];

export function packageCount(input: PackageInput): { inHand: number; total: number; missing: { label: string; href: string }[] } {
  const items = input.groups.filter((g) => input.profileApproved || BEFORE_PROFILE.includes(g.key)).flatMap((g) => g.items);
  return {
    inHand: items.filter((i) => i.inHand).length,
    total: items.length,
    missing: items.filter((i) => !i.inHand).map(({ label, href }) => ({ label, href })),
  };
}
