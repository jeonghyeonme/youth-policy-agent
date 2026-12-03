// 대화 한 턴. 키는 여기서만 읽는다(D11). LLM 업체는 LLM_PROVIDER로 고르고 기본은 Groq다(D7, D23). 요청 본문(질문·선택값)을 로그에 남기지 않는다(AGENTS.md "개인정보", D10).
import { answer, reJudge } from "@/lib/chat/answer.ts";
import { BadRequest, parseChatRequest } from "@/lib/chat/validate.ts";
import { chatJson, llmFromEnv, RateLimitError } from "@/lib/llm/client.ts";
import { fetchPolicies } from "@/lib/sources/youthcenter.ts";
import type { PolicyQuery } from "@/lib/sources/youthcenter.ts";

const error = (status: number, message: string) => Response.json({ error: message }, { status });

export async function POST(request: Request) {
  const youthKey = process.env.YOUTHCENTER_API_KEY;
  const llm = llmFromEnv(process.env);
  if (!youthKey || "error" in llm) return error(500, "서버 설정이 끝나지 않았습니다");

  let req;
  try {
    req = parseChatRequest(await request.json());
  } catch (e) {
    return error(400, e instanceof BadRequest ? e.message : "요청 형식이 올바르지 않습니다");
  }

  try {
    const deps = { chat: chatJson(llm), fetchPolicies: (query: PolicyQuery) => fetchPolicies(query, youthKey), today: new Date() };
    const { followUp } = req;
    const result = followUp ? await reJudge({ ...req, followUp }, deps) : await answer(req, deps);
    return Response.json(result);
  } catch (e) {
    if (e instanceof RateLimitError) return error(503, "지금 이용자가 많습니다. 잠시 후 다시 시도해 주세요");
    // 원인만 남기고 요청 내용은 남기지 않는다
    console.error("chat failed:", e instanceof Error ? e.message : "unknown");
    return error(502, "정책 정보를 가져오지 못했습니다. 잠시 후 다시 시도해 주세요");
  }
}
