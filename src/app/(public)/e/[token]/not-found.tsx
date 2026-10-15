// Every link that opens nothing reads the same (unknown, a draft, or a business no longer here), so the page tells nobody which it was.
export default function EstimateNotFound() {
  return (
    <main className="mx-auto w-full max-w-[72ch] px-4 py-16 sm:px-6">
      <h1 className="page-title">Link not active</h1>
      <p className="mt-3">This estimate link does not open an estimate. Ask the business that sent it for a new link.</p>
    </main>
  );
}
