// The printed pages (Audit Task 13; plan refresh §T13): no app shell, and always the light theme, as the public proposal pages are. The
// wrapper carries [data-proposal], the hook globals.css keeps light under a dark `theme` cookie (the whole document, its scrollbar and its
// background). The proxy still gates every /clients/... address on a session, and each page reads through row-level security.
export default function PrintLayout({ children }: { children: React.ReactNode }) {
  return (
    <div data-proposal className="light min-h-dvh bg-background text-foreground">
      {children}
    </div>
  );
}
