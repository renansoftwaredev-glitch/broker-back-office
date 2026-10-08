import Image from "next/image";

// A centered 400 px column on the page background: the horizontal logo (the dark one in the light theme, the white one in the dark theme),
// then a card that holds the page. The logo is never paired with a slogan here.
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-[400px] flex-1 flex-col justify-center gap-6 px-4 py-10">
      <Image src="/brand/logo-horizontal-dark.png" alt="Trifecta" width={1153} height={288} loading="eager" className="h-8 w-auto self-center dark:hidden" />
      <Image src="/brand/logo-horizontal-white.png" alt="Trifecta" width={1153} height={288} loading="eager" className="hidden h-8 w-auto self-center dark:block" />
      <div className="card flex flex-col gap-6 p-6">{children}</div>
    </main>
  );
}
