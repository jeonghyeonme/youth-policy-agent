// api/chat 요청 본문 검증(경계). 통과하면 안쪽 코드는 형식을 믿는다.
import { KEYWORD, MAJOR, MINOR } from "../llm/vocab.ts";
import { ANSWERS, HOUSING, INCOME_BANDS } from "./types.ts";
import type { ChatRequest, FollowUp } from "./types.ts";

export class BadRequest extends Error {}

const code = (value: unknown, prefix: string, name: string): string => {
  if (typeof value !== "string" || !new RegExp(`^${prefix}\\d{3}$`).test(value)) throw new BadRequest(`${name} 코드가 올바르지 않다`);
  return value;
};

const optional = <T>(value: unknown, parse: (v: unknown) => T): T | undefined => (value === undefined ? undefined : parse(value));

const oneOf = <T extends string>(allowed: readonly T[], name: string) => (value: unknown): T => {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) throw new BadRequest(`${name} 값이 올바르지 않다`);
  return value as T;
};

const nullableOneOf = <T extends string>(allowed: readonly T[], name: string) => (value: unknown): T | null =>
  value === null || value === undefined ? null : oneOf(allowed, name)(value);

/** 검색 요청값은 코드정의서 목록 안에서만, 답은 선택지로만 받는다(AGENTS.md "개인정보", D21) */
const parseFollowUp = (value: unknown): FollowUp => {
  const o = (value ?? {}) as Record<string, unknown>;
  const q = (o.query ?? {}) as Record<string, unknown>;
  if (!Array.isArray(o.answers) || o.answers.length === 0 || o.answers.length > 8) throw new BadRequest("확인 질문 답은 1~8개다");
  return {
    query: { major: oneOf(MAJOR, "대분류")(q.major), minor: nullableOneOf(MINOR, "중분류")(q.minor), keyword: nullableOneOf(KEYWORD, "정책 키워드")(q.keyword) },
    answers: o.answers.map((a) => {
      const x = (a ?? {}) as Record<string, unknown>;
      if (typeof x.policyId !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(x.policyId)) throw new BadRequest("정책 번호가 올바르지 않다");
      if (typeof x.question !== "string" || x.question.length === 0 || x.question.length > 200) throw new BadRequest("확인 질문은 1~200자다");
      return { policyId: x.policyId, question: x.question, answer: oneOf(ANSWERS, "답")(x.answer) };
    }),
  };
};

export const parseChatRequest = (body: unknown): ChatRequest => {
  const o = (body ?? {}) as Record<string, unknown>;
  const p = (o.profile ?? {}) as Record<string, unknown>;
  const question = typeof o.question === "string" ? o.question.trim() : "";
  if (question.length === 0 || question.length > 300) throw new BadRequest("질문은 1~300자다");
  if (typeof p.age !== "number" || !Number.isInteger(p.age) || p.age < 15 || p.age > 49) throw new BadRequest("나이는 15~49 정수다");
  if (typeof p.sggCode !== "string" || !/^\d{5}$/.test(p.sggCode)) throw new BadRequest("시군구 코드는 5자리 숫자다");
  const householdSize = optional(p.householdSize, (v) => {
    if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 6) throw new BadRequest("가구원 수는 1~6이다");
    return v;
  });
  return {
    question,
    profile: {
      age: p.age,
      sggCode: p.sggCode,
      job: code(p.job, "0013", "취업 상태"),
      school: optional(p.school, (v) => code(v, "0049", "학력")),
      marital: optional(p.marital, (v) => code(v, "0055", "혼인")),
      special: optional(p.special, (v) => {
        if (!Array.isArray(v)) throw new BadRequest("특화 요건은 목록이다");
        return v.map((c) => code(c, "0014", "특화 요건"));
      }),
      incomeBand: optional(p.incomeBand, oneOf(INCOME_BANDS, "소득 구간")),
      housing: optional(p.housing, oneOf(HOUSING, "주택 여부")),
      householdSize,
    },
    ...(o.followUp !== undefined && { followUp: parseFollowUp(o.followUp) }),
  };
};
