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
export type AnthropicMock = {
  url: string;
  answer: Record<string, string>;
  requests: { model: string }[];
  bodies: string[];
  reply: ((body: Record<string, unknown>) => MockReply | Promise<MockReply>) | null;
  close(): Promise<void>;
};

export async function startAnthropicMock({ port = 0, keepBodies = false }: { port?: number; keepBodies?: boolean } = {}): Promise<AnthropicMock> {
  const holder: { server?: Server } = {};
  const mock: AnthropicMock = {
    url: "",
    answer: { wanted: "A visit for the upstairs AC, which blows warm air.", agreed: "A visit on Thursday between 8 and 10 am.", next_step: "Text the booking." },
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
    if (own) {
      response.writeHead(own.status, { "content-type": "application/json" });
      return void response.end(JSON.stringify(own.body));
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        id: `msg_${mock.requests.length}`,
        type: "message",
        role: "assistant",
        model: body.model,
        content: [{ type: "text", text: JSON.stringify(mock.answer) }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 900, output_tokens: 60 },
      }),
    );
  });
  await new Promise<void>((resolve) => holder.server!.listen(port, "127.0.0.1", resolve));
  mock.url = `http://127.0.0.1:${(holder.server.address() as AddressInfo).port}`;
  return mock;
}
