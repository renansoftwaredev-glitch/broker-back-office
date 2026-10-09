// The public pages (a prospect's proposal link): no app shell, and always the light theme. `.light` re-declares the light tokens
// (globals.css), so they hold here even when a `theme` cookie puts `.dark` on <html>.
export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div data-proposal className="light min-h-dvh bg-background text-foreground">
      {children}
    </div>
  );
}
