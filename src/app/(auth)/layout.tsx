import { BrandLogo } from "@/components/brand-logo";
import { getBrand } from "@/lib/brand";

// A centered 400 px column on the page background: the copy's logo, or its name (broker P0 Task 9), then a card that holds the page. The side padding is on the outer box, so the column
// itself is the full 400 px.
export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex flex-1 flex-col justify-center px-4 py-10">
      <div className="mx-auto flex w-full max-w-[400px] flex-col gap-6">
        <BrandLogo brand={await getBrand()} tone="light" className="self-center" />
        <div className="card flex flex-col gap-6 p-6">{children}</div>
      </div>
    </main>
  );
}
