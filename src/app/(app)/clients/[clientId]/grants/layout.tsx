import { ActionStatus } from "@/components/action-status";

// Gate 3C carry (Task 42c): the grant pages share one page-level status line (ActionStatus), held here so an action's words outlive the
// refresh that takes its button off the page. Each page still checks its client's pack and the grant desk itself.
export default function GrantsLayout({ children }: LayoutProps<"/clients/[clientId]/grants">) {
  return <ActionStatus>{children}</ActionStatus>;
}
