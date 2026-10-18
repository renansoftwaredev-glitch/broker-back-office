// A stand-in for Claude's Messages API (POST /v1/messages) for the e2e run (Task R4b-3): the app is started with ANTHROPIC_BASE_URL pointing
// here and a test-only key, so no e2e run reaches Anthropic whatever .env.local holds. It answers every request with `mock.answer` as the
// structured output's text (the shape runAiStep parses), and keeps how many requests came and which models they named, never their text.
// Integration and unit tests hand runAiStep a fake client instead.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export type AnthropicMock = { url: string; answer: Record<string, string>; requests: { model: string }[]; close(): Promise<void> };

export async function startAnthropicMock({ port = 0 }: { port?: number } = {}): Promise<AnthropicMock> {
  const holder: { server?: Server } = {};
  const mock: AnthropicMock = {
    url: "",
    answer: { wanted: "A visit for the upstairs AC, which blows warm air.", agreed: "A visit on Thursday between 8 and 10 am.", next_step: "Text the booking." },
    requests: [],
    close: () => new Promise((resolve, reject) => holder.server!.close((error) => (error ? reject(error) : resolve()))),
  };
  holder.server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    if (request.method !== "POST" || !request.url?.startsWith("/v1/messages") || !request.headers["x-api-key"]) {
      response.writeHead(404, { "content-type": "application/json" });
      return void response.end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: "not found" } }));
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { model: string };
    mock.requests.push({ model: body.model });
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
