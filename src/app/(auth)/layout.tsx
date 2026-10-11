import Image from "next/image";

// A centered 400 px column on the page background: the horizontal logo (the dark one in the light theme, the white one in the dark theme),
// then a card that holds the page. The logo is never paired with a slogan here. The side padding is on the outer box, so the column
// itself is the full 400 px.
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex flex-1 flex-col justify-center px-4 py-10">
      <div className="mx-auto flex w-full max-w-[400px] flex-col gap-6">
        {/* sizes: the drawn width (32 px high), so the browser fetches a 128 or 256 px copy, not the 1153 px source */}
        <Image src="/brand/logo-horizontal-dark.png" alt="Trifecta" width={1153} height={288} sizes="128px" loading="eager" className="h-8 w-auto self-center dark:hidden" />
        <Image src="/brand/logo-horizontal-white.png" alt="Trifecta" width={1153} height={288} sizes="128px" loading="eager" className="hidden h-8 w-auto self-center dark:block" />
        <div className="card flex flex-col gap-6 p-6">{children}</div>
      </div>
    </main>
  );
}
