// 대화는 브라우저 sessionStorage에만 둔다(D11, D21). 서버·DB에는 저장하지 않는다.
import type { Answer, ChatRequest, ChatResponse } from "../chat/types.ts";

export type Profile = ChatRequest["profile"];
/** answered가 있으면 앞 턴 확인 질문에 답해 다시 판정한 턴이다(D21). question은 처음 질문 그대로 */
export type Turn = { question: string; answered?: { name: string; question: string; answer: Answer }[]; result: { ok: true; data: ChatResponse } | { ok: false; message: string } };
export type Saved = { profile: Profile | null; turns: Turn[] };

export const KEY = "youth-policy-chat";
export const EMPTY: Saved = { profile: null, turns: [] };

/** 저장된 값이 깨졌거나 예전 형식이면 빈 상태로 시작한다 */
export const parseSaved = (raw: string | null): Saved => {
  if (!raw) return EMPTY;
  try {
    const o = JSON.parse(raw) as Partial<Saved>;
    const turns = Array.isArray(o.turns) ? o.turns.filter((t): t is Turn => typeof t?.question === "string" && typeof t?.result?.ok === "boolean") : [];
    const profile = o.profile && typeof o.profile.age === "number" && typeof o.profile.sggCode === "string" ? o.profile : null;
    return { profile, turns };
  } catch {
    return EMPTY;
  }
};

/** 사생활 보호 모드 등에서 저장소가 막혀 있으면 조용히 넘어간다(화면은 그대로 동작) */
export const load = (storage: Pick<Storage, "getItem"> | undefined): Saved => {
  try {
    return parseSaved(storage?.getItem(KEY) ?? null);
  } catch {
    return EMPTY;
  }
};

export const save = (storage: Pick<Storage, "setItem"> | undefined, saved: Saved): void => {
  try {
    storage?.setItem(KEY, JSON.stringify(saved));
  } catch {
    // 저장 실패는 화면 동작에 영향이 없다
  }
};
