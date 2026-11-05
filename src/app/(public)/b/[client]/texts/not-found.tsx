import { MessageSquareOff } from "lucide-react";
import { LinkCard } from "@/components/booking/link-state";

// Every texting page that shows nothing reads the same (an unknown business, one in Deleted, one the receptionist never texts for), so the
// page tells nobody which it was.
export default function TextsNotFound() {
  return (
    <LinkCard>
      <span className="flex size-11 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
        <MessageSquareOff aria-hidden="true" className="size-5" />
      </span>
      <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">This page is not available</h1>
      <p className="text-[0.9375rem] leading-6 text-muted-foreground">The link may be old. Contact the business for help.</p>
    </LinkCard>
  );
}
