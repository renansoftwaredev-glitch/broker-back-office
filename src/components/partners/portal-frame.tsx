import Image from "next/image";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";

// The partner portal's two frames (Task 94a; mockups mock-partner-sign-in and mock-partner-home): plain HTML that works without
// JavaScript, the light theme (the (public) layout), the Trifecta logo and the program's name. No CRM navigation, no tool names.

export const PORTAL_BUTTON = buttonVariants({ size: "lg" }) + " min-h-11 w-full px-5 text-base";

const Logo = ({ className }: { className: string }) => (
  // sizes: the drawn width, so the browser fetches a small copy of the 1153 px source
  <Image src="/brand/logo-horizontal-dark.png" alt="Trifecta" width={1153} height={288} sizes="128px" loading="eager" className={className} />
);

/** The sign-in pages: a centered 400 px column, the logo, then a card. */
export function SignInFrame({ program, children }: { program: string; children: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col justify-center px-4 py-10">
      <div className="mx-auto flex w-full max-w-[400px] flex-col gap-6">
        <Logo className="h-8 w-auto self-center" />
        <div className="card flex flex-col gap-5 p-6 [overflow-wrap:anywhere]">{children}</div>
        <p className="meta text-center">{`Not a partner yet? Ask your contact at ${program}.`}</p>
      </div>
    </main>
  );
}

/** A signed-in page: the header (logo, program, the person, Sign out), then the page. */
export function PortalFrame({ program, person, signOut, children }: { program: string; person: string; signOut: { action: string; csrf: string }; children: ReactNode }) {
  return (
    <>
      <header className="flex h-14 items-center gap-4 border-b bg-card px-4 md:h-16 md:px-8">
        <Logo className="h-6 w-auto md:h-7" />
        <span className="hidden truncate border-l pl-4 font-heading text-base font-semibold md:block">{program}</span>
        <div className="ml-auto flex min-w-0 items-center gap-3">
          <span className="hidden truncate text-sm text-muted-foreground sm:block">{person}</span>
          <form method="post" action={signOut.action}>
            <input type="hidden" name="csrf" value={signOut.csrf} />
            <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" }) + " min-h-8"}>
              Sign out
            </button>
          </form>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8 md:py-10 [overflow-wrap:anywhere]">{children}</main>
    </>
  );
}
