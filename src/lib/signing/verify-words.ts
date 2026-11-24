/**
 * What a match says (ES-2a fix round 1, item 4): a sealed copy is the file exactly as it was sealed; a copy signed before the seal shipped
 * (signing_requests.sealed, set when the copy is stored) is the file exactly as it was stored when it was signed, with no seal in it. The
 * Verify page's script says the same (verify-form.tsx).
 */
export function matchWords(answer: { title: string; status: string; signers: number; sealed: boolean }): string {
  const what = `It is the signed copy of "${answer.title}" (${answer.status}, ${answer.signers} ${answer.signers === 1 ? "signer" : "signers"})`;
  return answer.sealed
    ? `${what}, exactly as it was sealed.`
    : `${what}, unchanged since it was signed. It was signed before documents here carried a digital seal, so a PDF reader shows no signature in it.`;
}
