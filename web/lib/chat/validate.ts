// api/chat 요청 본문 검증(경계). 통과하면 안쪽 코드는 형식을 믿는다.
import { KEYWORD, MAJOR, MINOR } from "../llm/vocab.ts";
import { ANSWERS, HOUSING, INCOME_BANDS } from "./types.ts";
import type { ChatRequest, FollowUp, PolicyClass, Profile } from "./types.ts";

export class BadRequest extends Error {}

const code = (value: unknown, prefix: string, name: string): string => {
  if (typeof value !== "string" || !new RegExp(`^${prefix}\\d{3}$`).test(value)) throw new BadRequest(`${name} 코드가 올바르지 않다`);
  return value;
};

const optional = <T>(value: unknown, parse: (v: unknown) => T): T | undefined => (value === undefined || value === null ? undefined : parse(value));

const oneOf = <T extends string>(allowed: readonly T[], name: string) => (value: unknown): T => {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) throw new BadRequest(`${name} 값이 올바르지 않다`);
  return value as T;
};

const nullableOneOf = <T extends string>(allowed: readonly T[], name: string) => (value: unknown): T | null =>
  value === null || value === undefined ? null : oneOf(allowed, name)(value);

const policyId = (v: unknown): string => {
  if (typeof v !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(v)) throw new BadRequest("정책 번호가 올바르지 않다");
  return v;
};

const text300 = (v: unknown, name: string): string => {
  const t = typeof v === "string" ? v.trim() : "";
  if (t.length === 0 || t.length > 300) throw new BadRequest(`${name}은 1~300자다`);
  return t;
};

/** 조건은 모두 선택 항목이다(D24). 있으면 코드 값 형식만 받는다 */
export const parseProfile = (value: unknown): Profile => {
  if (value !== undefined && (typeof value !== "object" || value === null || Array.isArray(value))) throw new BadRequest("조건 형식이 올바르지 않다");
  const p = (value ?? {}) as Record<string, unknown>;
  const profile: Profile = {
    age: optional(p.age, (v) => {
      if (typeof v !== "number" || !Number.isInteger(v) || v < 15 || v > 49) throw new BadRequest("나이는 15~49 정수다");
      return v;
    }),
    sggCode: optional(p.sggCode, (v) => {
      if (typeof v !== "string" || !/^(\d{5}|\d{2})$/.test(v)) throw new BadRequest("지역 코드는 시군구 5자리 또는 시·도 2자리 숫자다");
      return v;
    }),
    job: optional(p.job, (v) => code(v, "0013", "취업 상태")),
    school: optional(p.school, (v) => code(v, "0049", "학력")),
    marital: optional(p.marital, (v) => code(v, "0055", "혼인")),
    special: optional(p.special, (v) => {
      if (!Array.isArray(v) || v.length > 9) throw new BadRequest("특화 요건은 9개 이하 목록이다");
      return v.map((c) => code(c, "0014", "특화 요건"));
    }),
    incomeBand: optional(p.incomeBand, oneOf(INCOME_BANDS, "소득 구간")),
    housing: optional(p.housing, oneOf(HOUSING, "주택 여부")),
    householdSize: optional(p.householdSize, (v) => {
      if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 6) throw new BadRequest("가구원 수는 1~6이다");
      return v;
    }),
  };
  return Object.fromEntries(Object.entries(profile).filter(([, v]) => v !== undefined)) as Profile;
};

/** 분류는 코드정의서 목록 안에서만 받는다 */
const parseClass = (value: unknown): PolicyClass => {
  const q = (value ?? {}) as Record<string, unknown>;
  return { major: oneOf(MAJOR, "대분류")(q.major), minor: nullableOneOf(MINOR, "중분류")(q.minor), keyword: nullableOneOf(KEYWORD, "정책 키워드")(q.keyword) };
};

/** 검색 요청값은 코드정의서 목록 안에서만, 답은 선택지로만 받는다(AGENTS.md "개인정보", D21). 추가 입력은 300자까지(D24) */
const parseFollowUp = (value: unknown): FollowUp => {
  const o = (value ?? {}) as Record<string, unknown>;
  if (!Array.isArray(o.policyIds) || o.policyIds.length === 0 || o.policyIds.length > 8) throw new BadRequest("다시 판정할 정책은 1~8개다");
  if (!Array.isArray(o.answers) || o.answers.length > 8) throw new BadRequest("확인 질문 답은 8개 이하다");
  const extra = o.extra === undefined || o.extra === "" ? undefined : text300(o.extra, "추가 정보");
  if (o.answers.length === 0 && extra === undefined) throw new BadRequest("확인 질문 답이나 추가 정보가 필요하다");
  const policyIds = [...new Set(o.policyIds.map(policyId))];
  return {
    query: parseClass(o.query),
    policyIds,
    answers: o.answers.map((a) => {
      const x = (a ?? {}) as Record<string, unknown>;
      const id = policyId(x.policyId);
      if (!policyIds.includes(id)) throw new BadRequest("답한 정책이 다시 판정할 정책에 없다");
      if (typeof x.question !== "string" || x.question.length === 0 || x.question.length > 200) throw new BadRequest("확인 질문은 1~200자다");
      return { policyId: id, question: x.question, answer: oneOf(ANSWERS, "답")(x.answer) };
    }),
    ...(extra !== undefined && { extra }),
  };
};

export const parseChatRequest = (body: unknown): ChatRequest => {
  const o = (body ?? {}) as Record<string, unknown>;
  return {
    question: text300(o.question, "질문"),
    profile: parseProfile(o.profile),
    ...(o.previous !== undefined && o.previous !== null && { previous: parseClass(o.previous) }),
    ...(o.followUp !== undefined && { followUp: parseFollowUp(o.followUp) }),
  };
};
