import { MY_CALLS_WORDS } from "@/lib/calls/words";

/** Calls in this browser (Task R4b-2): asks for the microphone once and lets it go at once. null when it works; else what to do, in words
 *  (a refusal says how to allow it; none found, or a browser that cannot ask, says so). Browser only. */
export async function micProblem(): Promise<string | null> {
  try {
    if (!navigator.mediaDevices?.getUserMedia) return MY_CALLS_WORDS.micMissing;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) track.stop();
    return null;
  } catch (failure) {
    const name = failure instanceof DOMException ? failure.name : "";
    return name === "NotAllowedError" || name === "SecurityError" ? MY_CALLS_WORDS.micBlocked : MY_CALLS_WORDS.micMissing;
  }
}
