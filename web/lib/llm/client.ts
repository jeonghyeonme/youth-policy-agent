// LLM 채팅 호출. 업체마다 OpenAI 호환 chat/completions를 fetch로 부른다(SDK 없이).
// 기본은 Groq gpt-oss-120b(D5, D7). 다른 업체는 평가 세트 비교용이다(D23). 바꾸는 것은 환경변수 LLM_PROVIDER·LLM_MODEL.
// 키는 업체별 환경변수로만 받는다. 요청·응답 본문을 로그에 남기지 않는다(AGENTS.md "개인정보").

export type Message = { role: "system" | "user"; content: string };

export type Usage = { prompt_tokens: number; completion_tokens: number };

/** 분당·일당 한도에 걸렸을 때. 화면에는 "잠시 후 다시"로 보여 준다. */
export class RateLimitError extends Error {
  readonly retryAfterSeconds: number | null;
  constructor(retryAfterSeconds: number | null) {
    super("LLM 사용 한도에 걸렸다");
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** LLM 호출 실패(HTTP 오류, 시간 초과, 연결 실패, 내용 없음, JSON 아님). 메시지에 응답 내용을 넣지 않는다(사용자 질문이 되풀이될 수 있다) */
export class LlmError extends Error {}

/** 로그에 남길 실패 종류. 운영 빌드는 클래스 이름을 줄이므로 글자로 적는다. LlmError 문구에는 업체와 오류 종류만 있다(위) */
export const llmFailureKind = (e: LlmError | RateLimitError): string => (e instanceof RateLimitError ? "RateLimitError" : `LlmError (${e.message})`);

/** 추론 강도. 추론 토큰도 분당 한도를 먹는 것으로 보인다(log/029). */
export type ReasoningEffort = "low" | "medium" | "high";

export type ChatJson = (messages: Message[], options?: { reasoningEffort?: ReasoningEffort }) => Promise<{ json: unknown; usage: Usage | null }>;

export type ProviderId = "groq" | "gemini" | "openrouter" | "nvidia" | "openai";

export type Provider = {
  id: ProviderId;
  url: string;
  /** null이면 LLM_MODEL로 반드시 정한다(무료 모델 목록이 자주 바뀌는 업체) */
  defaultModel: string | null;
  keyEnv: string;
  /** 추론 강도를 보내는 방법. OpenRouter만 reasoning.effort 객체를 쓴다 */
  reasoning: "reasoning_effort" | "reasoning_object";
  /** false면 temperature를 보내지 않는다. OpenAI 추론 모델은 기본값(1) 말고는 받지 않는다(문서 기준, 실측 전) */
  temperature?: false;
  /** true면 정책들을 한 요청으로 판정한다. 정책마다 보내면 지시문이 정책 수만큼 들어가 무료 분당 한도(약 8,000토큰)를 넘는다(log/073) */
  judgeTogether?: true;
};

/** 엔드포인트는 각 업체 문서(2026-12-03 확인). JSON 모드는 Groq만 실측했다(나머지는 parseJsonContent가 코드 블록도 읽는다). */
export const PROVIDERS: Readonly<Record<ProviderId, Provider>> = {
  groq: { id: "groq", url: "https://api.groq.com/openai/v1/chat/completions", defaultModel: "openai/gpt-oss-120b", keyEnv: "GROQ_API_KEY", reasoning: "reasoning_effort", judgeTogether: true },
  gemini: { id: "gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", defaultModel: null, keyEnv: "GEMINI_API_KEY", reasoning: "reasoning_effort" },
  openrouter: { id: "openrouter", url: "https://openrouter.ai/api/v1/chat/completions", defaultModel: null, keyEnv: "OPENROUTER_API_KEY", reasoning: "reasoning_object" },
  nvidia: { id: "nvidia", url: "https://integrate.api.nvidia.com/v1/chat/completions", defaultModel: "openai/gpt-oss-120b", keyEnv: "NVIDIA_API_KEY", reasoning: "reasoning_effort" },
  /** 유료. 평가 비교 전용(2026-12-08 PM 승인, log/059). 이해 단계가 reasoning_effort를 보내므로 추론 모델만 쓴다 */
  openai: { id: "openai", url: "https://api.openai.com/v1/chat/completions", defaultModel: null, keyEnv: "OPENAI_API_KEY", reasoning: "reasoning_effort", temperature: false },
};

export type LlmConfig = { provider: Provider; model: string; apiKey: string };

/** 환경변수에서 업체·모델·키를 고른다. 빠진 것이 있으면 무엇을 채울지 알려 주는 문구로 실패한다(키 값은 문구에 넣지 않는다). */
export const llmFromEnv = (env: Record<string, string | undefined>): LlmConfig | { error: string } => {
  const id = env.LLM_PROVIDER || "groq";
  if (!Object.hasOwn(PROVIDERS, id)) return { error: `LLM_PROVIDER는 ${Object.keys(PROVIDERS).join(", ")} 중 하나다` };
  const provider = PROVIDERS[id as ProviderId];
  const model = env.LLM_MODEL || provider.defaultModel;
  if (!model) return { error: `${id}는 LLM_MODEL을 정해야 한다` };
  const apiKey = env[provider.keyEnv];
  if (!apiKey) return { error: `${provider.keyEnv}가 없다` };
  return { provider, model, apiKey };
};

/** 응답이 ```json 블록으로 싸여 와도 읽는다. */
export const parseJsonContent = (content: string): unknown => {
  const trimmed = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(trimmed);
};

/** api/chat 한 번이 60초(maxDuration) 안에 끝나도록. LLM은 질문당 2회 */
const TIMEOUT_MS = 25_000;

/** JSON 하나를 돌려받는 호출. 실험(judge_experiment.py)과 같은 설정이다. */
export const chatJson =
  ({ provider, model, apiKey }: LlmConfig, fetchImpl: typeof fetch = fetch): ChatJson =>
  async (messages, options = {}) => {
    const effort = options.reasoningEffort;
    let res: Response;
    try {
      res = await fetchImpl(provider.url, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          messages,
          ...(provider.temperature !== false && { temperature: 0 }),
          response_format: { type: "json_object" },
          ...(effort && (provider.reasoning === "reasoning_object" ? { reasoning: { effort } } : { reasoning_effort: effort })),
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new LlmError(`${provider.id} ${e instanceof Error && e.name === "TimeoutError" ? "시간 초과" : "연결 실패"}`);
    }
    if (res.status === 429) {
      const retry = Number(res.headers.get("retry-after"));
      throw new RateLimitError(Number.isFinite(retry) && retry > 0 ? retry : null);
    }
    if (!res.ok) throw new LlmError(`${provider.id} HTTP ${res.status}`);
    const data = (await res.json().catch(() => null)) as { choices?: { message?: { content?: string } }[]; usage?: Usage } | null;
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new LlmError(`${provider.id} 응답에 내용이 없다`);
    let json: unknown;
    try {
      json = parseJsonContent(content);
    } catch {
      // JSON.parse 오류 메시지는 입력 일부를 담는다. 응답 내용을 버리고 종류만 남긴다
      throw new LlmError(`${provider.id} 응답이 JSON이 아니다`);
    }
    return { json, usage: data?.usage ?? null };
  };

/**
 * 대체 업체(log/063, PM 2026-12-08): 기본 업체가 Groq가 아니고 GROQ_API_KEY가 있으면 Groq 기본 모델(D5·D7)로 받는다.
 * LLM_MODEL은 기본 업체 것이라 쓰지 않는다. 대체할 수 없으면 null.
 */
export const fallbackFromEnv = (env: Record<string, string | undefined>): LlmConfig | null => {
  if ((env.LLM_PROVIDER || "groq") === "groq" || !env.GROQ_API_KEY) return null;
  const config = llmFromEnv({ GROQ_API_KEY: env.GROQ_API_KEY });
  return "error" in config ? null : config;
};

/** 한도(429: 분당·일당 한도, 크레딧 소진)에 걸리면 같은 요청을 대체 업체로 한 번 보낸다. 다른 오류는 그대로 던진다 */
export const withFallback =
  (primary: ChatJson, fallback: ChatJson | null, onFallback: () => void = () => {}): ChatJson =>
  async (messages, options) => {
    try {
      return await primary(messages, options);
    } catch (e) {
      if (!fallback || !(e instanceof RateLimitError)) throw e;
      onFallback();
      return fallback(messages, options);
    }
  };
