import { Phone } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { formatPhone } from "@/lib/contacts/phone";

// The booking page's top bar (Task R5b-2, the approved mockup): the business's logo (an https link from its payment settings) or its first
// letter, its name, and Call when its first location has a phone. Nothing of the platform.
export function BusinessBar({ business, phone, logoUrl }: { business: string; phone: string | null; logoUrl: string | null }) {
  return (
    <header className="border-b bg-card">
      <div className="mx-auto flex w-full max-w-5xl items-center gap-3.5 px-8 py-4 max-md:gap-3 max-md:px-4 max-md:py-3.5">
        {logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logoUrl} alt="" referrerPolicy="no-referrer" className="size-11 shrink-0 rounded-[0.625rem] object-contain" />
        ) : (
          <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-[0.625rem] bg-primary font-heading text-lg font-semibold text-sidebar-primary shadow-xs">
            {business.trim().charAt(0).toUpperCase() || "B"}
          </span>
        )}
        <p className="min-w-0 font-heading text-xl leading-6 font-semibold tracking-[-0.005em] [overflow-wrap:anywhere] max-md:text-[1.0625rem] max-md:leading-[1.375rem]">{business}</p>
        {phone && (
          <a href={`tel:${phone}`} aria-label={`Call ${business}, ${formatPhone(phone)}`} className={`${buttonVariants({ variant: "outline" })} ml-auto shrink-0`}>
            <Phone aria-hidden="true" className="size-4" />
            <span>Call</span>
            <span className="tabular-nums max-md:hidden">{formatPhone(phone)}</span>
          </a>
        )}
      </div>
    </header>
  );
}
