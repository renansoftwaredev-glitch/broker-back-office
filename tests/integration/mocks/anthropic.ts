// A stand-in for Claude's Messages API (POST /v1/messages) for the e2e run (Task R4b-3): the app is started with ANTHROPIC_BASE_URL pointing
// here and a test-only key, so no e2e run reaches Anthropic whatever .env.local holds. It answers every request with `mock.answer` as the
// structured output's text (the shape runAiStep parses), and keeps how many requests came and which models they named, never their text
// unless asked (`keepBodies`, Task R4c-1 fix round 1: an integration test checks what reached the model). Unit tests hand runAiStep a
// fake client instead.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

// `reply` (Audit Task 11): when set, it answers a request instead (its body and status), so a test can return web search usage and
// citations, or refuse a model; null falls through to the default answer. It may answer later (a promise: a slow model, Task R6b-2 fix round 1).
type MockReply = { status: number; body: unknown } | null;
// AIO-1 Part B (B5): Auto-pilot's second check (its system prompt starts with JUDGE_START) gets `judge`, a confident pass by default, so a
// test about the reply sees it sent; a test about the check sets `judge` (or `reply`).
export const JUDGE_START = "You check one text message";
export type AnthropicMock = {
  url: string;
  answer: Record<string, string>;
  judge: { verdict: string; reason: string; confidence: number };
  requests: { model: string }[];
  bodies: string[];
  reply: ((body: Record<string, unknown>) => MockReply | Promise<MockReply>) | null;
  close(): Promise<void>;
};

type StreamedMessage = {
  content: { type: string; text?: string; id?: string; name?: string; input?: unknown }[];
  stop_reason: string;
  usage: { input_tokens: number; output_tokens: number };
} & Record<string, unknown>;

// A message as the Messages API streams it: message_start (no content yet), one start, delta and stop per text block (Task DS-3: or per
// tool_use block, its input as one input_json_delta), the stop reason and output tokens in message_delta, then message_stop.
function streamed(message: StreamedMessage): string {
  const event = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  const { content, stop_reason, usage, ...rest } = message;
  return [
    event("message_start", { message: { ...rest, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: usage.input_tokens, output_tokens: 1 } } }),
    ...content.flatMap((block, index) =>
      block.type === "tool_use"
        ? [
            event("content_block_start", { index, content_block: { type: "tool_use", id: block.id ?? `toolu_${index}`, name: block.name, input: {} } }),
            event("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input ?? {}) } }),
            event("content_block_stop", { index }),
          ]
        : [
            event("content_block_start", { index, content_block: { type: "text", text: "" } }),
            event("content_block_delta", { index, delta: { type: "text_delta", text: block.text ?? "" } }),
            event("content_block_stop", { index }),
          ],
    ),
    event("message_delta", { delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: usage.output_tokens } }),
    event("message_stop", {}),
  ].join("");
}

export async function startAnthropicMock({ port = 0, keepBodies = false }: { port?: number; keepBodies?: boolean } = {}): Promise<AnthropicMock> {
  const holder: { server?: Server } = {};
  const mock: AnthropicMock = {
    url: "",
    answer: { wanted: "A visit for the upstairs AC, which blows warm air.", agreed: "A visit on Thursday between 8 and 10 am.", next_step: "Text the booking." },
    judge: { verdict: "pass", reason: "It answers the customer and breaks no rule.", confidence: 0.95 },
    requests: [],
    bodies: [],
    reply: null,
    close: () => new Promise((resolve, reject) => holder.server!.close((error) => (error ? reject(error) : resolve()))),
  };
  holder.server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    if (request.method !== "POST" || !request.url?.startsWith("/v1/messages") || !request.headers["x-api-key"]) {
      response.writeHead(404, { "content-type": "application/json" });
      return void response.end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: "not found" } }));
    }
    const raw = Buffer.concat(chunks).toString("utf8");
    const body = JSON.parse(raw) as { model: string };
    mock.requests.push({ model: body.model });
    if (keepBodies) mock.bodies.push(raw);
    const own = (await mock.reply?.(body as Record<string, unknown>)) ?? null;
    const message = own?.body ?? {
      id: `msg_${mock.requests.length}`,
      type: "message",
      role: "assistant",
      model: body.model,
      content: [{ type: "text", text: JSON.stringify(String((body as { system?: unknown }).system ?? "").startsWith(JUDGE_START) ? mock.judge : mock.answer) }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 900, output_tokens: 60 },
    };
    const status = own?.status ?? 200;
    // Task F1-3b: a streamed call (the statement reader's) gets a 200's message as server-sent events; an error status stays plain JSON
    if ((body as { stream?: unknown }).stream === true && status === 200) {
      response.writeHead(200, { "content-type": "text/event-stream" });
      return void response.end(streamed(message as StreamedMessage));
    }
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(message));
  });
  await new Promise<void>((resolve) => holder.server!.listen(port, "127.0.0.1", resolve));
  mock.url = `http://127.0.0.1:${(holder.server.address() as AddressInfo).port}`;
  return mock;
}
