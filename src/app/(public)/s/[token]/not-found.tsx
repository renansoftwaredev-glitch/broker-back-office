// Every dead link reads the same (unknown, expired, turned to paper, or of a removed account), so the page tells nobody which it was.
export default function SigningLinkNotFound() {
  return (
    <main className="mx-auto w-full max-w-[72ch] px-4 py-16 sm:px-6">
      <h1 className="page-title">This link is no longer active</h1>
      <p className="mt-3">Ask the business that sent it to you for a new link.</p>
    </main>
  );
}
