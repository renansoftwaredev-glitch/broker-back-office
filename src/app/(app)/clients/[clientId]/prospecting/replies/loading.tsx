import { Block, PageSkeleton } from "@/components/page-skeleton";

// Task R6d-1: the Replies board's loading state (the Task 99 pattern): its header, the line of replies to answer, then Needs you.
export default function Loading() {
  return (
    <PageSkeleton label="replies" title="Replies" intro="Replies to prospecting email, read from the outreach mailboxes every 5 minutes. Replies from prospects are never answered automatically: a person answers each one." actions>
      <Block lines={1} />
      <Block lines={6} />
      <Block lines={3} />
    </PageSkeleton>
  );
}
