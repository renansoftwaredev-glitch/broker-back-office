// Task 6 (spec §7.2, F3): the parse worker's entry, run by text.ts in a worker thread with its own heap limit, no environment and a hard
// 20 s terminate. It takes one job (a DOCX's bytes and the char cap) and answers its page text or a code. The ".ts" import is for Node,
// which strips this file's types itself when the unit tests start it; the server build bundles it.
import { parentPort, workerData } from "node:worker_threads";
import { docxText } from "./docx-text.ts";

// T6-b: the test hook is inert unless the parent passed workerData.testHooks, which no production path does (only the unit tests' Worker)
const testHooks = (workerData as { testHooks?: unknown } | null)?.testHooks === true;

parentPort?.on("message", (message: { bytes: Uint8Array; maxChars: number } | "__test_hang") => {
  if (message === "__test_hang") {
    while (testHooks) {
      // a parse that never ends, until text.ts terminates this thread
    }
    return;
  }
  void docxText(message.bytes, message.maxChars).then((answer) => parentPort?.postMessage(answer));
});
