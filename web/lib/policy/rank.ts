// D9 3단계: 순위. 질문 단어가 정책 이름에 든 정도를 가장 크게 보고, 고른 정책 키워드·맞춤도·지역 전용을 더한다.
// 동점이면 마감 임박 → 조회수. 상위 TOP_N건만 판정(LLM)에 넘긴다.
// log/050: 평가 세트 정답 13개로 잰 결과 예전 규칙(본문 일치 위주) 상위 8건 8/13 → 이 규칙 상위 5건 9/13.
import type { Policy, Profile } from "./types.ts";
import { UNEMPLOYED } from "./types.ts";

/** 판정에 넘기는 건수. 8건에서 줄였다: 위 순위로 5건이 예전 8건보다 정답을 더 담고, 판정 입력이 약 27% 준다(추정, log/050) */
export const TOP_N = 5;

/** 거의 모든 청년 정책에 들어 있어 순위를 가르지 못하는 단어 */
const GENERIC = new Set(["청년", "지원", "정책", "사업"]);

/** 순위를 가를 수 있는 단어만 남긴다. 유사 검색(D25)도 같은 기준을 쓴다: 흔한 단어는 거의 모든 정책과 1.0으로 닮는다(log/057) */
export const usefulTerms = (terms: readonly string[]): string[] => terms.filter((t) => !GENERIC.has(t));

const count = (text: string, terms: readonly string[]): number => terms.filter((t) => text.includes(t)).length;

/** 질문 단어가 이름에 들면 3점, 설명·지원 내용에만 들면 1점 */
export const termScore = (p: Policy, terms: readonly string[]): number => {
  const useful = usefulTerms(terms);
  return 3 * count(p.name, useful) + count(`${p.summary} ${p.support}`, useful.filter((t) => !p.name.includes(t)));
};

/** 시군구 전용 2, 시도 전역 1, 전국 0. 사용자가 스스로 찾기 어려운 동네 정책을 앞에 둔다. */
export const locality = (p: Policy): 0 | 1 | 2 => {
  const n = p.regionCodes.length;
  return n <= 5 ? 2 : n <= 30 ? 1 : 0;
};

/** 조건이 사용자에게 콕 집어 맞는 정도: 미취업을 명시했는지, 청년 나이대로 좁혔는지 */
export const fit = (p: Policy, profile: Profile): number =>
  (profile.job === UNEMPLOYED && p.jobCodes.includes(UNEMPLOYED) ? 1 : 0) + (p.age !== null && p.age.max <= 39 ? 1 : 0);

const score = (p: Policy, profile: Profile, terms: readonly string[], keyword: string | null): number =>
  termScore(p, terms) + (keyword && p.keywords.includes(keyword) ? 2 : 0) + fit(p, profile) + locality(p);

const endTime = (p: Policy): number => p.applyEnd?.getTime() ?? Number.POSITIVE_INFINITY;

/** terms: LLM이 고른 순위용 단어. keyword: LLM이 고른 정책 키워드(코드정의서). 키워드는 거르지 않고 가산만 한다(log/048) */
export const rank = (policies: readonly Policy[], profile: Profile, terms: readonly string[], keyword: string | null = null): Policy[] =>
  [...policies].sort(
    (a, b) => score(b, profile, terms, keyword) - score(a, profile, terms, keyword) || endTime(a) - endTime(b) || b.views - a.views,
  );

export const top = (policies: readonly Policy[], profile: Profile, terms: readonly string[], keyword: string | null = null, n = TOP_N): Policy[] =>
  rank(policies, profile, terms, keyword).slice(0, n);
