import { LockKeyhole, Link2 } from "lucide-react";

// The connect invite pages' parts (engine Task 69): the one heading and its sentence, and the two facts under the button.

export function InviteHeading({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex flex-col gap-2">
      <h1 className="font-heading text-2xl leading-8 font-medium tracking-[-0.01em] text-balance">{title}</h1>
      <p className="text-[0.9375rem] leading-6">{text}</p>
    </div>
  );
}

export function InviteFacts({ provider, business }: { provider: string; business: string }) {
  return (
    <ul className="flex flex-col gap-2 border-t pt-4 text-[0.8125rem] leading-5 text-muted-foreground">
      <li className="flex gap-2">
        <LockKeyhole aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand" />
        {`You sign in on ${provider}'s own page. Trifecta never sees your password.`}
      </li>
      <li className="flex gap-2">
        <Link2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand" />
        {`This link works once, and only for ${business}.`}
      </li>
    </ul>
  );
}
