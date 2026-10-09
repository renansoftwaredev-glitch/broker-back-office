// The public pages (a prospect's proposal link): no app shell, and always the light theme, even when a `theme` cookie puts `.dark` on
// <html>. globals.css gives `.light` every light token, and gives the whole document the light background, text and color scheme once
// it holds [data-proposal].
export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div data-proposal className="light min-h-dvh bg-background text-foreground">
      {children}
    </div>
  );
}
