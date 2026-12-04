// 화면에서 api/chat을 부르고 결과를 Turn으로 바꾼다. 서버 오류 문구는 서버가 정한 것을 그대로 보여 준다.
import type { ChatRequest, ChatResponse } from "../chat/types.ts";
import type { Turn } from "./session.ts";

const FALLBACK = "답변을 받지 못했습니다. 잠시 후 다시 시도해 주세요";

/** 서버 상한(60초)보다 조금 길게. 그 뒤에는 서버가 끊었을 것이다 */
const TIMEOUT_MS = 70_000;

export const sendChat = async (req: ChatRequest, fetchImpl: typeof fetch = fetch, timeoutMs = TIMEOUT_MS): Promise<Turn["result"]> => {
  try {
    const res = await fetchImpl("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(req), signal: AbortSignal.timeout(timeoutMs) });
    const body = (await res.json().catch(() => null)) as (ChatResponse & { error?: string }) | null;
    if (res.ok && body && Array.isArray(body.cards)) return { ok: true, data: body };
    return { ok: false, message: body?.error ?? FALLBACK };
  } catch (e) {
    if (e instanceof Error && e.name === "TimeoutError") return { ok: false, message: "답변이 너무 오래 걸려 멈췄어요. 잠시 후 다시 시도해 주세요" };
    return { ok: false, message: "서버에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요" };
  }
};
