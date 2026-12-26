import { expect, test } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";

const nodeRequire = createRequire(import.meta.url);
const { discoverLocalLlmEndpoints, pickRecommendedModels } = nodeRequire(
  "../dist-main/llm-discover.cjs",
) as typeof import("../desktop/llm-discover.cts");

async function listen(handler: Parameters<typeof createServer>[0]): Promise<{ server: Server; port: number }> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, port: (server.address() as { port: number }).port };
}

async function close(server: Server) {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

test("pickRecommendedModels prefers compact chat models and separates embedding models", () => {
  expect(pickRecommendedModels(["llama3:8b", "nomic-embed-text:latest", "qwen3.5:2b"])).toEqual({
    chat: "qwen3.5:2b",
    embedding: "nomic-embed-text:latest",
  });
  expect(pickRecommendedModels(["mistral:7b", "deepseek-r1:14b", "qwen2.5:32b", "gemma3:12b"])).toEqual({
    chat: "mistral:7b",
    embedding: "",
  });
});

test("discoverLocalLlmEndpoints detects Ollama, OpenAI-compatible servers, Hermes 401, and ignores unrelated HTTP", async () => {
  const ollama = await listen((req, res) => {
    if (req.url === "/api/tags") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        models: [{ name: "llama3:8b" }, { name: "nomic-embed-text" }, { name: "qwen3:1.7b" }],
      }));
      return;
    }
    res.writeHead(404).end();
  });
  const lmstudio = await listen((req, res) => {
    if (req.url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "qwen2.5-3b-instruct" }, { id: "bge-small-en" }] }));
      return;
    }
    res.writeHead(404).end();
  });
  const hermes = await listen((req, res) => {
    if (req.url === "/v1/models") {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    res.writeHead(404).end();
  });
  const unrelated = await listen((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: "unrelated" }));
  });
  const hermesUnrelated = await listen((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ hello: "world" }));
  });

  try {
    const found = await discoverLocalLlmEndpoints(700, [
      {
        id: "ollama",
        name: "Ollama",
        baseUrl: `http://127.0.0.1:${ollama.port}/v1`,
        kind: "model",
        alias: "",
        needsApiKey: false,
        ollamaTagsUrl: `http://127.0.0.1:${ollama.port}/api/tags`,
      },
      {
        id: "lmstudio",
        name: "LM Studio",
        baseUrl: `http://127.0.0.1:${lmstudio.port}/v1`,
        kind: "model",
        alias: "",
        needsApiKey: false,
      },
      {
        id: "hermesAgent",
        name: "Hermes Agent",
        baseUrl: `http://127.0.0.1:${hermes.port}/v1`,
        kind: "agent",
        alias: "hermes",
        needsApiKey: true,
        defaultModel: "hermes-agent",
      },
      {
        id: "local",
        name: "Other",
        baseUrl: `http://127.0.0.1:${unrelated.port}/v1`,
        kind: "model",
        alias: "",
        needsApiKey: false,
      },
      {
        id: "hermesAgent",
        name: "Fake Hermes",
        baseUrl: `http://127.0.0.1:${hermesUnrelated.port}/v1`,
        kind: "agent",
        alias: "hermes",
        needsApiKey: true,
        defaultModel: "hermes-agent",
      },
    ], false);

    expect(found).toHaveLength(3);

    const foundOllama = found.find((item) => item.id === "ollama")!;
    expect(foundOllama.recommendedModel).toBe("qwen3:1.7b");
    expect(foundOllama.recommendedEmbeddingModel).toBe("nomic-embed-text");
    expect(foundOllama.needsApiKey).toBe(false);
    expect(foundOllama.authRequired).toBe(false);

    const foundLm = found.find((item) => item.id === "lmstudio")!;
    expect(foundLm.recommendedModel).toBe("qwen2.5-3b-instruct");
    expect(foundLm.recommendedEmbeddingModel).toBe("bge-small-en");
    expect(foundLm.kind).toBe("model");

    const foundHermes = found.find((item) => item.id === "hermesAgent")!;
    expect(foundHermes.kind).toBe("agent");
    expect(foundHermes.alias).toBe("hermes");
    expect(foundHermes.recommendedModel).toBe("hermes-agent");
    expect(foundHermes.needsApiKey).toBe(true);
    expect(foundHermes.authRequired).toBe(true);
  } finally {
    await Promise.all([
      close(ollama.server),
      close(lmstudio.server),
      close(hermes.server),
      close(unrelated.server),
      close(hermesUnrelated.server),
    ]);
  }
});
