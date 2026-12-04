// D9 1단계: 질문에서 온통청년 분류(대분류·중분류·정책 키워드)와 순위용 단어를 고른다.
// 고른 값은 코드정의서 목록으로 다시 검증한다. 목록 밖이면 버린다.
import type { ChatJson, Message } from "./client.ts";
import { KEYWORD, MAJOR, MINOR, MINOR_MAJOR, pick } from "./vocab.ts";
import type { Keyword, Major, Minor } from "./vocab.ts";

/** 질문에서 정책 분야를 고르지 못했다. 사용자에게 다시 물어 달라고 한다 */
export class UnderstandError extends Error {}

export type Understanding = { major: Major; minor: Minor | null; keyword: Keyword | null; terms: string[] };

const SYSTEM = `너는 청년 정책 검색 도우미다. 사용자의 질문을 읽고 온통청년 정책 분류를 고른다.
- major: 반드시 다음 중 하나 — ${MAJOR.join(", ")}
- minor: 다음 중 질문에 가장 맞는 하나, 애매하면 null — ${MINOR.join(", ")}
- keyword: 다음 중 질문에 분명히 맞는 하나, 애매하면 null — ${KEYWORD.join(", ")}
- terms: 정책 이름·설명에서 찾을 짧은 단어 2~5개(예: 월세, 지원금). 사용자의 개인 정보(나이, 지역, 소득 등)는 넣지 않는다.
JSON 하나만 출력한다: {"major": "...", "minor": "..." 또는 null, "keyword": "..." 또는 null, "terms": ["..."]}`;

export const understandMessages = (question: string): Message[] => [
  { role: "system", content: SYSTEM },
  { role: "user", content: question },
];

/** LLM 출력을 검증한다. major가 목록에 없으면 질문을 이해하지 못한 것으로 보고 실패한다. */
export const parseUnderstanding = (json: unknown): Understanding => {
  const o = (json ?? {}) as Record<string, unknown>;
  const minor = pick(MINOR, o.minor);
  // 대분류가 중분류와 맞지 않으면 중분류 쪽 대분류를 쓴다(log/048). 대분류가 없어도 중분류로 정한다
  const chosen = pick(MAJOR, o.major);
  const major = minor && !(chosen && MINOR_MAJOR[minor].includes(chosen)) ? MINOR_MAJOR[minor][0] : chosen;
  if (!major) throw new UnderstandError("질문에서 정책 분류를 고르지 못했다");
  const terms = Array.isArray(o.terms)
    ? o.terms.filter((t): t is string => typeof t === "string" && t.length > 0 && t.length <= 20).slice(0, 5)
    : [];
  return { major, minor, keyword: pick(KEYWORD, o.keyword), terms };
};

export const understand = async (question: string, chat: ChatJson): Promise<Understanding> =>
  // 분류 하나 고르는 쉬운 일이라 추론을 줄인다. 기본값으로는 추론 토큰을 617개 썼다(log/029).
  parseUnderstanding((await chat(understandMessages(question), { reasoningEffort: "low" })).json);
