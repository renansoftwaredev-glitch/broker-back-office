import { MessageSquareText } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { BusinessBar } from "@/components/booking/business-bar";
import { LINES } from "@/lib/receptionist/lines";
import { TEXT_SAMPLE } from "@/lib/receptionist/texts";
import { createAnonSupabase } from "@/lib/supabase/anon";

// /b/<booking slug>/texts (Task RXb-2; spec rx-receptionist-spec.md §10.8, §20 item 4; Nm5): the page a client's texting campaign cites for
// sign-ups by phone call. It shows the business's name, the question the receptionist asks before any text, what the texts are and what the
// first one looks like with its opt-out line. Nothing private: no number, address, person or record. No session: receptionist_texts_page
// runs as anon and answers the name only, or nothing (an unknown slug, a client in Deleted, one the receptionist never texts for), which
// reads the same "not available" page.

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const businessOf = cache(async (slug: string): Promise<string | null> => {
  if (!SLUG.test(slug) || slug.length > 60) return null;
  const { data, error } = await createAnonSupabase().rpc("receptionist_texts_page", { p_slug: slug });
  if (error) throw Object.assign(new Error("Could not read the texting page"), { code: error.code });
  const business = (data as { business?: unknown } | null)?.business;
  return typeof business === "string" && business.trim() !== "" ? business : null;
});

export async function generateMetadata({ params }: PageProps<"/b/[client]/texts">): Promise<Metadata> {
  const business = (await businessOf((await params).client)) ?? notFound();
  return { title: { absolute: `Texts after a call · ${business}` }, description: `How ${business} texts callers who ask for a link.`, robots: { index: false, follow: false } };
}

export default async function TextsPage({ params }: PageProps<"/b/[client]/texts">) {
  const business = (await businessOf((await params).client)) ?? notFound();
  return (
    <>
      <BusinessBar business={business} phone={null} logoUrl={null} />
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-4 py-10 md:py-14">
        <section className="flex flex-col items-start gap-3">
          <span className="flex size-11 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
            <MessageSquareText aria-hidden="true" className="size-5" />
          </span>
          <h1 className="page-title text-balance [overflow-wrap:anywhere] max-md:text-2xl max-md:leading-8">{`Texts from ${business} after a phone call`}</h1>
          <p className="text-[0.9375rem] leading-6 text-muted-foreground [overflow-wrap:anywhere]">
            {`When you call ${business}, the automated assistant that answers can text you a link you ask for, such as the booking page. It always asks first:`}
          </p>
          <blockquote className="w-full rounded-lg border-l-4 border-primary bg-card px-4 py-3 text-base leading-6">{`“${LINES.textConsent}”`}</blockquote>
        </section>
        <section aria-labelledby="texts-what" className="card flex flex-col gap-3 p-6">
          <h2 id="texts-what" className="font-heading text-lg leading-6 font-semibold">
            What you get
          </h2>
          <ul className="flex list-disc flex-col gap-2 pl-5 text-[0.9375rem] leading-6">
            <li>A text only after you say yes on the call.</li>
            <li>Only to the number you are calling from.</li>
            <li>Only the links you asked for on that call, at most 3 texts a call.</li>
            <li>No marketing texts.</li>
          </ul>
        </section>
        <section aria-labelledby="texts-sample" className="card flex flex-col gap-3 p-6">
          <h2 id="texts-sample" className="font-heading text-lg leading-6 font-semibold">
            The first text looks like this
          </h2>
          <p className="max-w-md rounded-2xl rounded-bl-sm bg-secondary px-4 py-3 text-[0.9375rem] leading-6 [overflow-wrap:anywhere]">{TEXT_SAMPLE(business)}</p>
        </section>
        <section aria-labelledby="texts-stop" className="flex flex-col gap-2">
          <h2 id="texts-stop" className="font-heading text-lg leading-6 font-semibold">
            To stop texts
          </h2>
          <p className="text-[0.9375rem] leading-6 [overflow-wrap:anywhere]">{`Reply STOP to any text from ${business}, and no more texts are sent. Message and data rates may apply.`}</p>
        </section>
      </main>
    </>
  );
}
