import Link from "next/link";

// The two tabs of Applications (spec §4.4: the board, with a Deadlines tab), drawn as a grant workspace's tabs are.
export function BoardTabs({ base, current }: { base: string; current: "board" | "deadlines" }) {
  const tabs = [["board", base, "Board"], ["deadlines", `${base}/deadlines`, "Deadlines"]] as const;
  return (
    <nav aria-label="Application views" className="max-w-full min-w-0 overflow-x-auto">
      <ul className="flex gap-5 border-b">
        {tabs.map(([key, href, label]) => (
          <li key={key} className="shrink-0">
            <Link href={href} aria-current={key === current ? "page" : undefined} className="tab-link -mb-px text-sm font-medium whitespace-nowrap">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
