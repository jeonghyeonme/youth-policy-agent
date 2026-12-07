// D9 1단계: 질문에서 온통청년 분류(대분류·중분류·정책 키워드)와 순위용 단어를 고른다.
// D24: 같은 호출에서 사용자 조건(나이·지역·취업 상태 등)도 뽑는다. 고른 값은 모두 코드정의서·지역 표로 다시 검증하고, 목록 밖이면 버린다.
// 민감한 정보(소득 금액·이름·주소)는 값을 받지 않고 들어 있었는지만 받는다(D24 F).
import type { Profile, Sensitive } from "../chat/types.ts";
import { HOUSING, SENSITIVE } from "../chat/types.ts";
import { codesOf } from "../policy/codes.ts";
import { regionCode, SEOUL_GU, SIDO } from "../policy/regions.ts";
import type { ChatJson, Message } from "./client.ts";
import { KEYWORD, MAJOR, MINOR, MINOR_MAJOR, pick } from "./vocab.ts";
import type { Keyword, Major, Minor } from "./vocab.ts";

/** 질문에서 정책 분야를 고르지 못했다. 사용자에게 다시 물어 달라고 한다 */
export class UnderstandError extends Error {}

/** 질문에서 뽑은 사용자 조건(코드 값)과 민감 정보 종류 */
export type Conditions = { profile: Profile; sensitive: Sensitive[] };

export type Understanding = { major: Major; minor: Minor | null; keyword: Keyword | null; terms: string[] } & Conditions;

const label = (prefix: string, skip: readonly string[] = []) => codesOf(prefix).filter(([, n]) => !skip.includes(n));
const JOBS = label("0013");
const SCHOOLS = label("0049");
const MARITAL = label("0055");
/** "기타"는 무엇인지 알 수 없어 뽑지 않는다 */
const SPECIAL = label("0014", ["기타"]);
const HOUSING_KNOWN = HOUSING.filter((h) => h !== "모름");

const names = (rows: readonly (readonly [string, string])[]) => rows.map(([, n]) => n).join(", ");

const SYSTEM = `너는 청년 정책 검색 도우미다. 사용자의 글을 읽고 온통청년 정책 분류와 사용자가 직접 말한 조건을 고른다.
- major: 반드시 다음 중 하나 — ${MAJOR.join(", ")}. 글에 정책 분야가 없으면 null
- minor: 다음 중 질문에 가장 맞는 하나, 애매하면 null — ${MINOR.join(", ")}
- keyword: 다음 중 질문에 분명히 맞는 하나, 애매하면 null — ${KEYWORD.join(", ")}
- terms: 정책 이름·설명에서 찾을 짧은 단어 2~5개(예: 월세, 지원금). 사용자의 개인 정보(나이, 지역, 소득, 이름, 주소 등)는 넣지 않는다.
- 조건은 사용자가 분명히 말한 것만 쓰고, 말하지 않았으면 null이다. 추측하지 않는다.
  - age: 만 나이 정수
  - region: 사는 곳. 서울이고 구를 말했으면 구 이름 하나 — ${names(SEOUL_GU)}. 그 밖에는 시·도 이름 하나 — ${SIDO.map((s) => s.name).join(", ")}(구·시·군을 말해도 시·도로 쓴다. 예: 부산 해운대구 → 부산, 수원 → 경기). 모르면 null
  - job: 다음 중 하나 — ${names(JOBS)}
  - school: 다음 중 하나 — ${names(SCHOOLS)}
  - marital: 다음 중 하나 — ${names(MARITAL)}
  - special: 해당한다고 말한 것 목록(없으면 []) — ${names(SPECIAL)}
  - housing: 다음 중 하나 — ${HOUSING_KNOWN.join(", ")}. "주택 있음"은 자기 집을 가졌다고 말한 경우만이다. 월세·전세로 산다거나 어디에 산다는 말만으로는 "주택 있음"이 아니다(무주택이라 말하지 않았으면 null)
  - household: 가구원 수 정수(혼자 살면 1)
- sensitive: 글에 다음이 들어 있으면 그 종류만 목록으로 쓴다(값은 쓰지 않는다) — ${SENSITIVE.join(", ")}. "소득 금액"은 연봉·월급처럼 구체적인 금액, "주소"는 구보다 자세한 주소(동·도로명·번지), "전화번호"는 휴대폰·전화번호, "주민등록번호"는 주민번호(앞자리만 있어도)다.
JSON 하나만 출력한다: {"major": "..." 또는 null, "minor": ..., "keyword": ..., "terms": [...], "age": ..., "region": ..., "job": ..., "school": ..., "marital": ..., "special": [...], "housing": ..., "household": ..., "sensitive": [...]}`;

export const understandMessages = (question: string): Message[] => [
  { role: "system", content: SYSTEM },
  { role: "user", content: question },
];

const byName = (rows: readonly (readonly [string, string])[], value: unknown): string | undefined =>
  typeof value === "string" ? rows.find(([, n]) => n === value)?.[0] : undefined;

const int = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : undefined;

/** LLM이 뽑은 조건을 코드 값으로 바꾼다. 목록 밖·범위 밖 값은 버린다 */
export const parseConditions = (json: unknown): Conditions => {
  const o = (json ?? {}) as Record<string, unknown>;
  const special = Array.isArray(o.special) ? [...new Set(o.special.map((s) => byName(SPECIAL, s)).filter((c): c is string => c !== undefined))] : [];
  const profile: Profile = {
    age: int(o.age, 15, 49),
    sggCode: regionCode(o.region) ?? undefined,
    job: byName(JOBS, o.job),
    school: byName(SCHOOLS, o.school),
    marital: byName(MARITAL, o.marital),
    special: special.length > 0 ? special : undefined,
    housing: pick(HOUSING_KNOWN, o.housing) ?? undefined,
    householdSize: int(o.household, 1, 6),
  };
  const sensitive = Array.isArray(o.sensitive) ? SENSITIVE.filter((s) => (o.sensitive as unknown[]).includes(s)) : [];
  return { profile: Object.fromEntries(Object.entries(profile).filter(([, v]) => v !== undefined)) as Profile, sensitive };
};

/** 숫자가 든 단어는 버린다. 금액·번지가 순위 단어로 새지 않게 한다(D24 F) */
const safeTerm = (t: unknown): t is string => typeof t === "string" && t.length > 0 && t.length <= 20 && !/\d/.test(t);

/**
 * LLM 출력을 검증한다. major가 목록에 없으면 앞 턴 분류(previous)를 쓰고, 그것도 없으면 질문을 이해하지 못한 것으로 보고 실패한다.
 * 앞 턴 분류를 쓸 때는 중분류·키워드도 앞 턴 것을 쓴다("27살이에요"처럼 조건만 말한 턴, D24 D).
 */
export const parseUnderstanding = (json: unknown, previous?: { major: string; minor: string | null; keyword: string | null }): Understanding => {
  const o = (json ?? {}) as Record<string, unknown>;
  const minor = pick(MINOR, o.minor);
  // 대분류가 중분류와 맞지 않으면 중분류 쪽 대분류를 쓴다(log/048). 대분류가 없어도 중분류로 정한다
  const chosen = pick(MAJOR, o.major);
  const major = minor && !(chosen && MINOR_MAJOR[minor].includes(chosen)) ? MINOR_MAJOR[minor][0] : chosen;
  const terms = Array.isArray(o.terms) ? o.terms.filter(safeTerm).slice(0, 5) : [];
  if (!major) {
    const prev = previous && pick(MAJOR, previous.major);
    if (!prev) throw new UnderstandError("질문에서 정책 분류를 고르지 못했다");
    return { major: prev, minor: pick(MINOR, previous.minor), keyword: pick(KEYWORD, previous.keyword), terms, ...parseConditions(json) };
  }
  return { major, minor, keyword: pick(KEYWORD, o.keyword), terms, ...parseConditions(json) };
};

// 분류 하나 고르는 쉬운 일이라 추론을 줄인다. 기본값으로는 추론 토큰을 617개 썼다(log/029).
const call = async (text: string, chat: ChatJson) => (await chat(understandMessages(text), { reasoningEffort: "low" })).json;

export const understand = async (question: string, chat: ChatJson, previous?: Parameters<typeof parseUnderstanding>[1]): Promise<Understanding> =>
  parseUnderstanding(await call(question, chat), previous);

/** 추가 정보 입력란(D24)에서 조건만 뽑는다. 분야가 없어도 실패하지 않는다 */
export const extractConditions = async (text: string, chat: ChatJson): Promise<Conditions> => parseConditions(await call(text, chat));
