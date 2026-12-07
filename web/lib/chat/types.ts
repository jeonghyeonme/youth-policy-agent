// api/chat 요청·응답 형식. D14로 고정했고, D24(대화형 추천)로 바꿨다: 조건 입력란 없이 질문에서 조건을 뽑고, 추천·비추천으로 답한다.
// followUp은 D21(이어지는 대화)이다. 화면(T9) 코드가 이 형식에 기댄다. 바꾸려면 PM 승인을 받는다(AGENTS.md "구조").
// 사용자 조건은 서버가 질문에서 뽑아 코드 값으로만 돌려주고, 브라우저가 sessionStorage에 두었다가 다음 요청에 함께 보낸다(D24).
import type { Verdict } from "../policy/types.ts";

export const INCOME_BANDS = ["2천만 원 미만", "2천~3천만 원", "3천~4천만 원", "4천~5천만 원", "5천만 원 이상", "모름"] as const;
export const HOUSING = ["무주택", "주택 있음", "모름"] as const;

/** 확인 질문에 대한 답. 선택지로만 받는다(D10, D21) */
export const ANSWERS = ["예", "아니오", "모름"] as const;
export type Answer = (typeof ANSWERS)[number];

/** 질문에 들어 있었지만 검색·판정에 쓰지 않은 민감한 정보 종류(D24 F). 값은 받지도 돌려주지도 않는다 */
export const SENSITIVE = ["소득 금액", "이름", "주소", "전화번호", "주민등록번호"] as const;
export type Sensitive = (typeof SENSITIVE)[number];

/** 사용자 조건. 모두 코드 값이고, 모르면 비워 둔다(D24: 정보가 없으면 그 조건으로 비추천하지 않는다) */
export type Profile = {
  /** 15~49 */
  age?: number;
  /** 서울 구는 시군구 5자리, 그 밖은 시·도 2자리(regions.ts SIDO, log/067). 없으면 전국 정책만 찾는다(D24) */
  sggCode?: string;
  /** 취업 상태 코드(코드정의서 0013xxx) */
  job?: string;
  /** 학력 코드(0049xxx) */
  school?: string;
  /** 혼인 코드(0055xxx) */
  marital?: string;
  /** 해당한다고 말한 특화 요건 코드(0014xxx) */
  special?: string[];
  /** 연 소득 구간(본인). 질문에서 뽑지 않는다(금액은 민감 정보, D24 F). 평가 세트가 직접 넣는다 */
  incomeBand?: (typeof INCOME_BANDS)[number];
  housing?: (typeof HOUSING)[number];
  /** 가구원 수 1~6(6은 6인 이상) */
  householdSize?: number;
};

/** 정책 분류(코드정의서 값). 앞 턴 응답의 query에서 terms를 뺀 것 */
export type PolicyClass = { major: string; minor: string | null; keyword: string | null };

/** 앞 턴 카드를 다시 판정한다(D21, D24). 대화 원문은 보내지 않는다 */
export type FollowUp = {
  /** 앞 턴 응답의 query 그대로. 같은 요청으로 정책을 다시 가져온다(캐시) */
  query: PolicyClass;
  /** 다시 판정할 정책. 1~8개 */
  policyIds: string[];
  /** 확인 질문과 사용자가 고른 답. 0~8개 */
  answers: { policyId: string; question: string; answer: Answer }[];
  /** 추가 정보 입력란. 300자 이하. 질문처럼 LLM에서 조건만 뽑고 검색어로 쓰지 않는다 */
  extra?: string;
};

export type ChatRequest = {
  /** 사용자가 친 질문. LLM에만 보낸다. 공공 API 검색어에는 넣지 않는다(AGENTS.md). 300자 이하 */
  question: string;
  /** 앞 턴까지 모은 조건(앞 응답의 profile 그대로). 처음에는 빈 객체 */
  profile: Profile;
  /** 앞 턴의 분류. 질문에 분야가 없으면("27살이에요") 이 분류로 다시 찾는다(D24 D) */
  previous?: PolicyClass;
  /** 있으면 새 검색 없이 이 정책들만 다시 판정한다. question은 앞 턴 질문 그대로 */
  followUp?: FollowUp;
};

export type Card = {
  id: string;
  name: string;
  operator: string;
  /** 지원 내용 앞부분 */
  support: string;
  /** 추천(내부 판정 "가능") / 비추천(그 밖). D24 B */
  recommend: boolean;
  /** 내부 판정. 비추천 안에서 "추가 확인 필요"(확인 필요)와 "해당 안 됨"(불가)을 나눈다 */
  verdict: Verdict;
  /** 판정 이유 한 문장 */
  reason: string;
  /** 추가 확인이 필요할 때 사용자에게 물을 질문 */
  askUser: string | null;
  /** 신청 종료일 YYYY-MM-DD. 상시면 null */
  applyEnd: string | null;
  url: string;
  /** 공고에서 더 확인할 조건 이름("나이", "학력", "대상: 여성" 등). 서버 규칙으로 만든다(log/061). LLM만 확인 필요라 한 것은 "세부 요건" */
  needs: string[];
};

/** 판정하지 않은 나머지 후보(log/061). 코드로 확실히 안 맞는 정책은 뺐다 */
export type OtherPolicy = Pick<Card, "id" | "name" | "operator" | "applyEnd" | "url" | "needs">;

export type ChatResponse = {
  /** ok: 판정했다. cannot_judge: 찾은 정책이 없거나 판정 단계가 실패해 판단할 수 없었다(D24 C) */
  status: "ok" | "cannot_judge";
  /** LLM이 질문에서 고른 분류(다시 판정·디버깅용) */
  query: { major: string; minor: string | null; keyword: string | null; terms: string[] };
  /** 지금까지 모은 조건. 브라우저가 저장했다가 다음 요청에 보낸다 */
  profile: Profile;
  /** 조건을 사람이 읽는 말로("26세", "서울 마포구", "미취업자"). "○○ 조건에 부합하는 정책들입니다" 안내에 쓴다(D24 E) */
  conditions: string[];
  /** 알려 주면 더 정확해지는 정보(D24 D) */
  askMore: string[];
  /** 질문에 있었지만 검색에 쓰지 않은 민감한 정보 종류(D24 F) */
  sensitive: Sensitive[];
  /** 지역을 몰라 전국 정책만 찾았으면 "nationwide"(D24) */
  regionScope: "local" | "nationwide";
  /** 필터를 통과한 정책 수. cards는 그중 상위 일부 */
  matched: number;
  cards: Card[];
  /** 카드로 보여 주지 않은 나머지 수 */
  more: number;
  /** 판정하지 않은 나머지 후보, 순위순 최대 OTHERS_MAX건(log/061). 화면은 접는 목록으로 보여 준다 */
  others: OtherPolicy[];
};
