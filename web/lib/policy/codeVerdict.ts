// D10 1단계: 코드 요건은 서버가 기계적으로 판정한다. LLM은 이 코드를 잘못 읽었다(log/019: 특화 요건 무시, "대졸 예정"을 "대졸"로).
// 서버가 LLM 판정을 바꾸면 이유와 확인 질문도 서버가 쓴다(log/029: LLM 이유가 "부합"인데 판정만 "확인 필요"였다).
import type { Policy, Profile, Verdict } from "./types.ts";
import { ANY } from "./types.ts";
import { CODE_NAMES as NAMES } from "./codes.ts";

const names = (codes: string[]): string => codes.map((c) => NAMES[c] ?? c).join(", ");

export type Finding = { verdict: Verdict; reason: string; askUser: string | null };

/** 학력 단계(코드정의서 순서). "기타"(0049009)는 순서가 없다. */
const SCHOOL_LEVEL: Record<string, number> = {
  "0049001": 1, "0049002": 2, "0049003": 3, "0049004": 4, "0049005": 5, "0049006": 6, "0049007": 7, "0049008": 8,
};

/**
 * 학력은 목록에 없다고 바로 "불가"로 하지 않는다(log/030). "고교 졸업"만 적힌 정책은 대개 "고졸 이상"이라 대졸자를 막으면 안 된다.
 * 사용자 학력이 목록의 가장 낮은 단계보다 낮거나, 목록 범위 안인데 빠져 있으면(일부러 뺀 것) "불가".
 * 가장 높은 단계보다 높으면 "확인 필요". 순서를 매길 수 없으면 "확인 필요".
 */
const schoolGap = (codes: readonly string[], value: string): "불가" | "확인 필요" => {
  const levels = codes.map((c) => SCHOOL_LEVEL[c]).filter((n): n is number => n !== undefined);
  const mine = SCHOOL_LEVEL[value];
  if (mine === undefined || levels.length === 0) return "확인 필요";
  return mine > Math.max(...levels) ? "확인 필요" : "불가";
};

const LISTS = [
  { field: "schoolCodes", any: ANY.school, key: "school", label: "학력" },
  { field: "maritalCodes", any: ANY.marital, key: "marital", label: "혼인" },
  { field: "jobCodes", any: ANY.job, key: "job", label: "취업 상태" },
] as const;

/**
 * 코드로 결론이 나면 판정·이유·질문을, 아니면 null을 돌려준다.
 * 학력·혼인·취업: 목록에 사용자 값이 없으면 "불가". 사용자 값을 모르면 판정하지 않는다(D24: 정보가 없으면 그 조건으로 비추천하지 않는다).
 * 특화 요건(여성·수급자 등): 사용자가 해당한다고 말하지 않았으면 "확인 필요". 일반 조건이 아니라 대상을 한정하는 요건이라서다.
 */
export const codeCheck = (p: Policy, profile: Profile): Finding | null => {
  let unknown: Finding | null = null;
  for (const { field, any, key, label } of LISTS) {
    const codes = p[field];
    if (codes.length === 0 || codes.includes(any)) continue;
    const value = profile[key];
    if (value !== undefined && !codes.includes(value)) {
      if (key === "school" && schoolGap(codes, value) === "확인 필요") {
        unknown ??= { verdict: "확인 필요", reason: `학력 요건이 ${names(codes)}로 적혀 있다(그 이상 학력도 되는지 확인 필요)`, askUser: `학력 요건(${names(codes)})이 "그 이상 학력도 가능"인지 공고에서 확인해 주세요.` };
        continue;
      }
      return { verdict: "불가", reason: `${label} 요건(${names(codes)})에 해당하지 않는다`, askUser: null };
    }
  }
  const special = p.specialCodes.filter((c) => c !== ANY.special);
  if (special.length > 0 && !special.some((c) => profile.special?.includes(c))) {
    return { verdict: "확인 필요", reason: `대상 요건이 있다: ${names(special)}`, askUser: `${names(special)} 중 해당하는 것이 있나요?` };
  }
  return unknown;
};

/**
 * 공고에서 더 확인해야 할 조건 이름(log/061, PM 2026-12-08 "서버 규칙으로"). 정책에 코드 제한이 있는데 사용자 값을 모르면 붙인다.
 * 사는 곳은 넣지 않는다: 모르면 전국 정책만 찾아서 지역 제한이 남지 않는다. 소득은 서술형이라 코드로 알 수 없어 넣지 않는다.
 */
export const needsInfo = (p: Policy, profile: Profile): string[] => {
  const needs: string[] = [];
  if (p.age !== null && profile.age === undefined) needs.push("나이");
  for (const { field, any, key, label } of LISTS) {
    const codes = p[field];
    if (codes.length === 0 || codes.includes(any)) continue;
    const value = profile[key];
    if (value === undefined || (key === "school" && !codes.includes(value) && schoolGap(codes, value) === "확인 필요")) needs.push(label);
  }
  const special = p.specialCodes.filter((c) => c !== ANY.special);
  if (special.length > 0 && !special.some((c) => profile.special?.includes(c))) needs.push(`대상: ${names(special)}`);
  return needs;
};

export const codeVerdict = (p: Policy, profile: Profile): Verdict | null => codeCheck(p, profile)?.verdict ?? null;

/** 서버 판정이 LLM 판정보다 앞선다. 서버가 판정을 바꿀 때는 이유·질문도 서버 것을 쓴다. */
export const combine = (server: Verdict | null, llm: Verdict): Verdict => {
  if (server === "불가") return "불가";
  if (server === "확인 필요" && llm === "가능") return "확인 필요";
  return llm;
};

export const merge = (server: Finding | null, llm: Finding): Finding => {
  const verdict = combine(server?.verdict ?? null, llm.verdict);
  const fromServer = server !== null && verdict !== llm.verdict;
  const chosen = fromServer ? server : llm;
  return { verdict, reason: chosen.reason, askUser: verdict === "확인 필요" ? chosen.askUser : null };
};
