import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PORTAL_BUTTON, PortalFrame } from "@/components/partners/portal-frame";
import { SelectField, TextField } from "@/components/text-field";
import { getBrand } from "@/lib/brand";
import { partnerPath } from "@/lib/partners/auth";
import { SEND_ERRORS } from "@/lib/partners/files";
import { agentCanSend } from "@/lib/partners/files-server";
import {
  cookieToken,
  programByCode,
  readSession,
  signInPath,
} from "@/lib/partners/portal";
import { consentTicks, PURPOSES } from "@/lib/partners/referral-form";

export const metadata: Metadata = {
  title: "Send a file",
  robots: { index: false, follow: false },
};

// Broker P1 Task 5 (spec 6.2): the signed-in agent sends a business owner's funding file. We email the owner the application link to fill
// gaps and sign; the agent adds documents on the file's page next. Messages come from a fixed list; nothing from the address bar is echoed.
export default async function SendFilePage({
  params,
  searchParams,
}: PageProps<"/partners/[code]/send">) {
  const { code } = await params;
  const query = await searchParams;
  const program = (await programByCode(code)) ?? notFound();
  const session = await readSession(code);
  if (!session) redirect(signInPath(code));
  // final review, Important 6: an agent who cannot send yet sees why, and where to fix it, instead of a form that would be refused
  const can = await agentCanSend(code, await cookieToken());
  if (can === "session") redirect(signInPath(code));
  const ticks = consentTicks(program.name, "form");
  const error =
    typeof query.error === "string" && Object.hasOwn(SEND_ERRORS, query.error)
      ? SEND_ERRORS[query.error]!
      : null;
  const field = "h-11 text-base";
  return (
    <PortalFrame
      brand={await getBrand()}
      code={code}
      current="send"
      program={program.name}
      person={session.person}
      earns={session.earns}
      signOut={{ action: partnerPath(code, "/sign-out"), csrf: session.csrf }}
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="page-title text-balance max-md:text-2xl max-md:leading-8">
            Send a file
          </h1>
          <p className="max-w-[62ch] text-[0.9375rem] leading-6 text-muted-foreground">
            {`Send us a business owner who wants funding. We email them the application to finish and sign. You can add their documents on the next page.`}
          </p>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {can !== "ok" && (
          <div className="card flex flex-col items-start gap-3 p-5">
            <p className="text-base">{SEND_ERRORS[can]}</p>
            <Link
              href={partnerPath(code, "/documents")}
              className="font-medium underline underline-offset-4 hover:no-underline"
            >
              Open your documents
            </Link>
          </div>
        )}
        {can === "ok" && (
          <form
            method="post"
            action={partnerPath(code, "/send/file")}
            className="card flex flex-col gap-4 p-5"
          >
            <input type="hidden" name="csrf" value={session.csrf} />
            <TextField
              label="Business name"
              id="business_name"
              required
              maxLength={200}
              className={field}
            />
            <div className="grid gap-4 md:grid-cols-2">
              <TextField
                label="Owner's first name"
                id="first_name"
                autoComplete="off"
                required
                maxLength={50}
                className={field}
              />
              <TextField
                label="Owner's last name"
                id="last_name"
                autoComplete="off"
                required
                maxLength={50}
                className={field}
              />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <TextField
                label="Owner's email"
                id="email"
                type="email"
                autoComplete="off"
                required
                maxLength={254}
                className={field}
              />
              <TextField
                label="Owner's phone"
                id="phone"
                type="tel"
                autoComplete="off"
                required
                maxLength={20}
                className={field}
              />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <TextField
                label="Amount wanted"
                id="amount"
                inputMode="decimal"
                placeholder="$50,000"
                required
                maxLength={14}
                hint="From $1,000 to $10,000,000"
                className={field}
              />
              <SelectField
                label="What the money is for"
                id="purpose"
                required
                defaultValue=""
                className={field}
              >
                <option value="" disabled>
                  Choose one
                </option>
                {PURPOSES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </SelectField>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                name="owner_tick"
                required
                className="mt-0.5 size-4"
              />
              <span>{ticks.owner}</span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                name="consent_tick"
                required
                className="mt-0.5 size-4"
              />
              <span>{ticks.consent}</span>
            </label>
            <button type="submit" className={PORTAL_BUTTON}>
              Send the file
            </button>
          </form>
        )}
      </div>
    </PortalFrame>
  );
}
