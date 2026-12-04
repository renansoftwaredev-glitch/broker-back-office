import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PORTAL_BUTTON, SignInFrame } from "@/components/partners/portal-frame";
import { control, TextField } from "@/components/text-field";
import { getBrand } from "@/lib/brand";
import { partnerPath } from "@/lib/partners/auth";
import { programByCode } from "@/lib/partners/portal";
import { JOIN_ERRORS } from "@/lib/partners/signup";
import { signupOpen } from "@/lib/partners/signup-server";

export const metadata: Metadata = { title: "Become a partner", robots: { index: false, follow: false } };

// Broker P1 Task 2 (spec 6.1): "Become a partner". Answers 404 until the broker turns signup on. After a post the page says "Check your
// email" whatever happened; messages come from a fixed list and nothing from the address bar is echoed.
export default async function Join({ params, searchParams }: PageProps<"/partners/[code]/join">) {
  const { code } = await params;
  const query = await searchParams;
  const program = (await programByCode(code)) ?? notFound();
  if (!(await signupOpen(code))) notFound();
  const brand = await getBrand();

  if (query.sent === "1" || query.confirmed === "1") {
    return (
      <SignInFrame brand={brand} program={program.name}>
        <h1 className="font-heading text-2xl leading-8 font-medium">{query.confirmed === "1" ? "Thank you" : "Check your email"}</h1>
        <p role="status">
          {query.confirmed === "1"
            ? `Thanks. ${program.name} will review your request and email you.`
            : "Check your email. If this address can sign up, we sent a link to confirm it."}
        </p>
      </SignInFrame>
    );
  }

  const error = typeof query.error === "string" && Object.hasOwn(JOIN_ERRORS, query.error) ? JOIN_ERRORS[query.error]! : null;
  const field = `h-11 ${control} text-base`;
  return (
    <SignInFrame brand={brand} program={program.name}>
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl leading-8 font-medium">{`Become a partner of ${program.name}`}</h1>
        <p className="meta">Send us your details. We review each request and email you.</p>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <form method="post" action={partnerPath(code, "/join/send")} className="flex flex-col gap-4">
        <TextField label="Your name" id="name" autoComplete="name" required minLength={2} maxLength={120} className={field} />
        <TextField label="Company" id="company" autoComplete="organization" required minLength={2} maxLength={160} className={field} />
        <TextField label="Email" id="email" type="email" autoComplete="email" required maxLength={254} className={field} />
        <TextField label="Phone" id="phone" type="tel" autoComplete="tel" required maxLength={20} className={field} />
        {/* the honeypot: hidden from people and screen readers; a bot that fills it gets the same answer and nothing is stored */}
        <div aria-hidden="true" className="hidden">
          <label htmlFor="website">Website</label>
          <input id="website" name="website" type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
        </div>
        <button type="submit" className={PORTAL_BUTTON}>
          Send my request
        </button>
      </form>
    </SignInFrame>
  );
}
