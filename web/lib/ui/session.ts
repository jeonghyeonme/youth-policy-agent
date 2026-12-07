// 대화는 브라우저 sessionStorage에만 둔다(D11, D21). 서버·DB에는 저장하지 않는다.
// D24: 조건은 입력란이 아니라 서버가 질문에서 뽑아 돌려준 값(코드)을 그대로 두었다가 다음 요청에 보낸다.
import { parseProfile } from "../chat/validate.ts";
import type { Answer, ChatResponse, PolicyClass, Profile } from "../chat/types.ts";
import type { Redacted } from "./redact.ts";

export type { Profile };
/**
 * answered·extra가 있으면 앞 턴 카드를 다시 판정한 턴이다(D21, D24). question은 처음 질문 그대로.
 * extra는 사용자가 추가 정보 입력란에 쓴 글이다. 이 브라우저에만 남는다.
 */
export type Turn = {
  question: string;
  answered?: { name: string; question: string; answer: Answer }[];
  extra?: string;
  /** 보내기 전에 브라우저에서 가린 값의 종류(log/070). question은 가린 뒤의 문장이다 */
  removed?: Redacted[];
  result: { ok: true; data: ChatResponse } | { ok: false; message: string };
};
/** profile: 지금까지 모은 조건. previous: 마지막 성공 턴의 분류(조건만 말한 다음 질문에 쓴다) */
export type Saved = { profile: Profile; previous: PolicyClass | null; turns: Turn[] };

export const KEY = "youth-policy-chat";
export const EMPTY: Saved = { profile: {}, previous: null, turns: [] };

/** 서버 검증과 같은 규칙으로 읽는다. 깨졌거나 예전 형식이면 빈 조건 */
const safeProfile = (v: unknown): Profile => {
  try {
    return parseProfile(v);
  } catch {
    return {};
  }
};

const isClass = (v: unknown): v is PolicyClass => typeof (v as PolicyClass | null)?.major === "string";

/** 저장된 값이 깨졌거나 예전 형식이면 빈 상태로 시작한다 */
export const parseSaved = (raw: string | null): Saved => {
  if (!raw) return EMPTY;
  try {
    const o = JSON.parse(raw) as Partial<Saved>;
    // 예전(D24 전) 턴은 응답 형식이 달라 화면이 그리지 못하므로 버린다
    const turns = Array.isArray(o.turns)
      ? o.turns.filter((t): t is Turn => typeof t?.question === "string" && typeof t?.result?.ok === "boolean" && (!t.result.ok || Array.isArray(t.result.data?.conditions)))
      : [];
    const previous = isClass(o.previous) ? { major: o.previous.major, minor: o.previous.minor ?? null, keyword: o.previous.keyword ?? null } : null;
    return { profile: safeProfile(o.profile), previous, turns };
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

/** 한 턴의 결과를 저장 상태에 붙인다. 성공하면 서버가 돌려준 조건·분류로 바꾸고, 실패하면 앞 상태를 둔다 */
export const addTurn = (saved: Saved, turn: Turn): Saved =>
  turn.result.ok
    ? {
        profile: turn.result.data.profile,
        previous: { major: turn.result.data.query.major, minor: turn.result.data.query.minor, keyword: turn.result.data.query.keyword },
        turns: [...saved.turns, turn],
      }
    : { ...saved, turns: [...saved.turns, turn] };
