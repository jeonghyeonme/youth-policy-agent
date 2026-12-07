import { test } from "node:test";
import assert from "node:assert/strict";
import { chatJson, fallbackFromEnv, LlmError, llmFromEnv, parseJsonContent, PROVIDERS, RateLimitError, withFallback } from "./client.ts";
import type { ChatJson } from "./client.ts";
import type { LlmConfig } from "./client.ts";

test("```json 블록으로 싸인 응답도 읽는다", () => {
  assert.deepEqual(parseJsonContent('```json\n{"a":1}\n```'), { a: 1 });
});

const capture = () => {
  const seen: { url: string; headers: Headers; body: string }[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    seen.push({ url, headers: new Headers(init.headers), body: String(init.body) });
    return Response.json({ choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
  }) as typeof fetch;
  return { seen, fakeFetch };
};

const config = (env: Record<string, string>): LlmConfig => {
  const c = llmFromEnv(env);
  assert.ok(!("error" in c), JSON.stringify(c));
  return c;
};

test("기본은 Groq gpt-oss-120b다: 아무것도 정하지 않으면 지금까지와 같은 요청을 보낸다 (D7)", async () => {
  const { seen, fakeFetch } = capture();
  const r = await chatJson(config({ GROQ_API_KEY: "TEST_KEY" }), fakeFetch)([{ role: "user", content: "hi" }]);
  assert.deepEqual(r.json, { ok: true });
  assert.equal(seen[0].url, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(seen[0].headers.get("authorization"), "Bearer TEST_KEY");
  const body = JSON.parse(seen[0].body);
  assert.equal(body.model, "openai/gpt-oss-120b");
  assert.deepEqual(body.response_format, { type: "json_object" });
  assert.equal(body.reasoning_effort, undefined);
  assert.ok(!seen[0].body.includes("TEST_KEY"));
});

test("업체마다 주소·키·추론 강도 보내는 방법이 다르다 (D23)", async () => {
  const { seen, fakeFetch } = capture();
  await chatJson(config({ GROQ_API_KEY: "G" }), fakeFetch)([], { reasoningEffort: "low" });
  await chatJson(config({ LLM_PROVIDER: "openrouter", LLM_MODEL: "some/model:free", OPENROUTER_API_KEY: "O" }), fakeFetch)([], { reasoningEffort: "low" });
  await chatJson(config({ LLM_PROVIDER: "gemini", LLM_MODEL: "gemini-flash-lite", GEMINI_API_KEY: "M" }), fakeFetch)([], { reasoningEffort: "low" });
  await chatJson(config({ LLM_PROVIDER: "nvidia", NVIDIA_API_KEY: "N" }), fakeFetch)([]);
  const bodies = seen.map((s) => JSON.parse(s.body));
  assert.equal(bodies[0].reasoning_effort, "low");
  assert.deepEqual([bodies[1].reasoning, bodies[1].reasoning_effort], [{ effort: "low" }, undefined]);
  assert.equal(bodies[2].reasoning_effort, "low");
  assert.deepEqual(seen.map((s) => s.headers.get("authorization")), ["Bearer G", "Bearer O", "Bearer M", "Bearer N"]);
  assert.deepEqual(seen.map((s) => new URL(s.url).host), ["api.groq.com", "openrouter.ai", "generativelanguage.googleapis.com", "integrate.api.nvidia.com"]);
  assert.deepEqual(bodies.map((b) => b.model), ["openai/gpt-oss-120b", "some/model:free", "gemini-flash-lite", "openai/gpt-oss-120b"]);
});

test("설정이 빠지면 무엇을 채울지 알려 주고, 키 값은 문구에 넣지 않는다", () => {
  assert.deepEqual(llmFromEnv({}), { error: "GROQ_API_KEY가 없다" });
  assert.deepEqual(llmFromEnv({ LLM_PROVIDER: "gemini", GEMINI_API_KEY: "SECRET" }), { error: "gemini는 LLM_MODEL을 정해야 한다" });
  const unknown = llmFromEnv({ LLM_PROVIDER: "toString", GROQ_API_KEY: "SECRET" });
  assert.ok("error" in unknown && unknown.error.startsWith("LLM_PROVIDER는") && !unknown.error.includes("SECRET"));
  assert.deepEqual(Object.keys(PROVIDERS), ["groq", "gemini", "openrouter", "nvidia", "openai"]);
  assert.deepEqual(llmFromEnv({ LLM_PROVIDER: "openai", OPENAI_API_KEY: "SECRET" }), { error: "openai는 LLM_MODEL을 정해야 한다" });
});

test("openai는 temperature를 보내지 않고 추론 강도는 reasoning_effort로 보낸다, 다른 업체는 temperature 0", async () => {
  const bodies: Record<string, unknown>[] = [];
  const fakeFetch = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const openai = llmFromEnv({ LLM_PROVIDER: "openai", LLM_MODEL: "some-reasoning-model", OPENAI_API_KEY: "K" });
  const groq = llmFromEnv({ GROQ_API_KEY: "K" });
  assert.ok(!("error" in openai) && !("error" in groq));
  await chatJson(openai, fakeFetch)([], { reasoningEffort: "low" });
  await chatJson(groq, fakeFetch)([]);
  assert.equal("temperature" in bodies[0], false);
  assert.equal(bodies[0].reasoning_effort, "low");
  assert.equal(bodies[1].temperature, 0);
});

test("429는 한도 오류로 바꾸고, 다른 오류는 업체 이름과 상태 코드만 남긴다", async () => {
  const limited = (async () => new Response("", { status: 429, headers: { "retry-after": "12" } })) as typeof fetch;
  await assert.rejects(chatJson(config({ GROQ_API_KEY: "K" }), limited)([]), (e: unknown) => e instanceof RateLimitError && e.retryAfterSeconds === 12);
  const broken = (async () => new Response("secret body", { status: 500 })) as typeof fetch;
  await assert.rejects(chatJson(config({ LLM_PROVIDER: "nvidia", NVIDIA_API_KEY: "K" }), broken)([]), /^Error: nvidia HTTP 500$/);
});

test("대체 업체(log/063): 기본 업체가 Groq가 아니고 Groq 키가 있을 때만 Groq 기본 모델로 대체한다", () => {
  const fb = fallbackFromEnv({ LLM_PROVIDER: "openai", LLM_MODEL: "gpt-5-mini", OPENAI_API_KEY: "O", GROQ_API_KEY: "G" });
  assert.ok(fb && fb.provider.id === "groq" && fb.model === "openai/gpt-oss-120b" && fb.apiKey === "G");
  assert.equal(fallbackFromEnv({ GROQ_API_KEY: "G" }), null, "기본이 Groq면 대체하지 않는다");
  assert.equal(fallbackFromEnv({ LLM_PROVIDER: "openai", OPENAI_API_KEY: "O" }), null, "Groq 키가 없으면 대체하지 않는다");
});

test("한도(429)에 걸리면 같은 요청을 대체 업체로 보내고, 다른 오류는 그대로 던진다", async () => {
  const ok: ChatJson = async () => ({ json: { from: "fallback" }, usage: null });
  const limited: ChatJson = async () => {
    throw new RateLimitError(30);
  };
  const broken: ChatJson = async () => {
    throw new LlmError("openai HTTP 500");
  };
  let switched = 0;
  assert.deepEqual((await withFallback(limited, ok, () => (switched += 1))([])).json, { from: "fallback" });
  assert.equal(switched, 1);
  await assert.rejects(withFallback(broken, ok)([]), LlmError);
  await assert.rejects(withFallback(limited, null)([]), RateLimitError);
});
