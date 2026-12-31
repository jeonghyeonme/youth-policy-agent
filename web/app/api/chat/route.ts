// 대화 한 턴. 키는 여기서만 읽는다(D11). 정책은 정책 DB(D18)에서, DB 설정이 없으면 온통청년 API에서 읽는다.
// LLM 업체는 LLM_PROVIDER로 고르고 기본은 Groq다(D7, D23).
// 요청 본문(질문·선택값)과 외부 응답 내용을 로그에 남기지 않는다(AGENTS.md "개인정보", D10). 실패는 종류만 남긴다(T10).
import { answer, reJudge } from "../../../lib/chat/answer.ts";
import { BadRequest, parseChatRequest } from "../../../lib/chat/validate.ts";
import { chatJson, fallbackFromEnv, LlmError, llmFailureKind, llmFromEnv, RateLimitError, withFallback } from "../../../lib/llm/client.ts";
import type { Judgement } from "../../../lib/llm/judge.ts";
import { UnderstandError } from "../../../lib/llm/understand.ts";
import { DbError } from "../../../lib/db/read.ts";
import { createTtlCache } from "../../../lib/sources/cache.ts";
import { policySourceFromEnv } from "../../../lib/sources/policies.ts";
import { PublicApiError } from "../../../lib/sources/youthcenter.ts";

/** 이해·온통청년 2회·판정 시간 초과(25 + 8 + 8 + 25초)를 감안한 상한. Vercel 함수 최대 실행 시간 */
export const maxDuration = 60;

/** 판정 캐시(log/065): 서버 인스턴스 메모리에만 30분. 키는 해시라 사용자 값이 그대로 남지 않고, 파일·DB·로그에 쓰지 않는다 */
const judgeCache = createTtlCache<Judgement>(30 * 60_000, 500);

const error = (status: number, message: string) => Response.json({ error: message }, { status });

/** 실패 종류 → 로그 이름, 상태 코드, 사용자 문구. 위에서부터 맞는 것 하나. 운영 빌드가 클래스 이름을 줄여서 이름을 따로 적는다(log/073) */
const FAILURES: [new (...args: never[]) => Error, string, number, string][] = [
  [RateLimitError, "RateLimitError", 503, "지금 이용자가 많습니다. 잠시 후 다시 시도해 주세요"],
  [UnderstandError, "UnderstandError", 422, "질문에서 찾을 정책 분야를 알아내지 못했어요. 일자리·주거·교육·복지·참여 중 무엇이 궁금한지 넣어 다시 물어봐 주세요"],
  [PublicApiError, "PublicApiError", 502, "온통청년에서 정책 정보를 가져오지 못했어요. 잠시 후 다시 시도해 주세요"],
  [DbError, "DbError", 502, "정책 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요"],
  [LlmError, "LlmError", 502, "AI 응답을 받지 못했어요. 잠시 후 다시 시도해 주세요"],
];

export async function POST(request: Request) {
  const source = policySourceFromEnv(process.env);
  const llm = llmFromEnv(process.env);
  if ("error" in source || "error" in llm) return error(500, "서버 설정이 끝나지 않았습니다");

  let req;
  try {
    req = parseChatRequest(await request.json());
  } catch (e) {
    return error(400, e instanceof BadRequest ? e.message : "요청 형식이 올바르지 않습니다");
  }

  try {
    // 기본 업체 한도에 걸리면 Groq로 넘긴다(log/063). 업체 이름만 남긴다
    const fallback = fallbackFromEnv(process.env);
    const chat = withFallback(chatJson(llm), fallback && chatJson(fallback), () => console.warn("llm fallback:", llm.provider.id, "→ groq"));
    const deps = {
      chat,
      fetchPolicies: source.fetch,
      similarPolicies: source.similar,
      today: new Date(),
      judgeCache,
      judgeTogether: llm.provider.judgeTogether,
      onJudgeFailure: (failures: (LlmError | RateLimitError)[]) => console.error("judge failed:", failures.map(llmFailureKind).join(", ")),
    };
    const { followUp } = req;
    const result = followUp ? await reJudge({ ...req, followUp }, deps) : await answer(req, deps);
    return Response.json(result);
  } catch (e) {
    const known = FAILURES.find(([kind]) => e instanceof kind);
    // 종류만 남긴다. 메시지·스택에는 외부 응답이나 사용자 값이 섞일 수 있다
    console.error("chat failed:", e instanceof LlmError ? llmFailureKind(e) : known ? known[1] : e instanceof Error ? e.name : "unknown");
    return known ? error(known[2], known[3]) : error(500, "답변을 만들지 못했어요. 잠시 후 다시 시도해 주세요");
  }
}
