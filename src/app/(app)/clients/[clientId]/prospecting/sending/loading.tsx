import { Block, PageSkeleton } from "@/components/page-skeleton";

// Task R6c-4: Sending today's loading state (the Task 99 pattern): its header, then the account's line, Waiting for Send and a domain's mailboxes.
export default function Loading() {
  return (
    <PageSkeleton label="sending today" title="Sending today" intro="Each outreach mailbox today: what it sent, what waits and why, and the pilot gates. Nothing goes out until a person approves it." actions>
      <Block lines={2} />
      <Block lines={4} />
      <Block lines={6} />
    </PageSkeleton>
  );
}
