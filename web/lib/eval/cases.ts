// 평가 세트(D22, D23). 질문 10개와 단계별 정답. 사용자는 모두 가상 인물이다.
// relevant·verdicts가 빈 질문은 아직 라벨 전이다. 첫 실행 결과(candidates)를 읽고 채운다(experiments/eval/README.md).
// E03~E09의 relevant는 2026-12-03 첫 실행을 보고 단 초안이다(log/041). E07·E08·E10은 후보가 0건이라 라벨 전이다.
import type { ChatRequest } from "../chat/types.ts";
import type { Major, Minor } from "../llm/vocab.ts";
import type { Verdict } from "../policy/types.ts";

export type EvalCase = {
  id: string;
  question: string;
  profile: ChatRequest["profile"];
  expect: {
    /** 이해: 맞다고 볼 대분류 */
    major: readonly Major[];
    /** 이해: 맞다고 볼 중분류. 없으면 채점하지 않는다 */
    minor?: readonly (Minor | null)[];
    /** 찾기: 상위 카드에 나와야 할 정책 이름(공백을 무시한 부분 일치). 빈 배열이면 라벨 전 */
    relevant: readonly string[];
    /** 판정: 정책 이름(부분 일치) → 정답 판정 */
    verdicts: Readonly<Record<string, Verdict>>;
  };
};

const SEOUL_JONGNO = "11110";
const SEOUL_GANGNAM = "11680";
const BUSAN_HAEUNDAE = "26350";
const UNEMPLOYED = "0013003";
const EMPLOYED = "0013001";
const PRE_FOUNDER = "0013006";
const COLLEGE_GRAD = "0049007";
const IN_COLLEGE = "0049005";
const SINGLE = "0055002";

export const CASES: readonly EvalCase[] = [
  {
    // 대표 질문 A(D2). 정답은 Q4 정답표(experiments/context-measurement/q4/labels.json)
    id: "E01",
    question: "서울 사는 26살인데 아직 취업 못 했어요. 받을 수 있는 지원금 있어요?",
    profile: { age: 26, sggCode: SEOUL_JONGNO, job: UNEMPLOYED, school: COLLEGE_GRAD, marital: SINGLE, householdSize: 1, incomeBand: "2천만 원 미만", housing: "무주택" },
    expect: {
      major: ["일자리"],
      minor: ["취업", null],
      relevant: ["취업날개", "게임사 프로젝트 현장교육", "청년일자리도약장려금", "돌봄보조 인력"],
      verdicts: {
        "군장병 전자책": "불가",
        "서울형 강소기업 육성": "불가",
        "게임사 프로젝트 현장교육": "확인 필요",
        "돌봄보조 인력": "확인 필요",
        "취업날개": "가능",
        "청년일자리도약장려금": "확인 필요",
        "일가정 양립 기업 환경": "불가",
        "클린사업장": "불가",
      },
    },
  },
  {
    // 대표 질문 B(D2). 정답은 Q4 정답표
    id: "E02",
    question: "첫 직장 때문에 자취를 시작해요. 연봉 3천인데 월세 지원 받을 수 있나요?",
    profile: { age: 27, sggCode: SEOUL_JONGNO, job: EMPLOYED, school: COLLEGE_GRAD, marital: SINGLE, householdSize: 1, incomeBand: "3천~4천만 원", housing: "무주택" },
    expect: {
      major: ["주거"],
      minor: ["전월세 및 주거급여 지원", "주택 및 거주지", null],
      relevant: ["청년 월세 지원", "청년주거 씨앗펀드", "전월세 안심계약"],
      verdicts: {
        "청년 월세 지원": "가능",
        "청년주거 씨앗펀드": "가능",
        "전월세 안심계약": "가능",
        "한지붕세대공감": "불가",
        "청년안심주택 공급": "확인 필요",
        "귀환 청년 주거지원": "확인 필요",
      },
    },
  },
  {
    id: "E03",
    question: "29살이고 카페 창업을 준비하고 있어요. 창업 자금이나 교육 지원 받을 수 있을까요?",
    profile: { age: 29, sggCode: SEOUL_GANGNAM, job: PRE_FOUNDER, school: COLLEGE_GRAD, marital: SINGLE, householdSize: 1, incomeBand: "2천만 원 미만", housing: "무주택" },
    // 라벨 초안(log/041): 같은 지역 일자리 후보(E04 실행)에 있던 창업 지원. 첫 실행은 키워드로 좁혀 1건만 남았다
    expect: { major: ["일자리"], minor: ["창업"], relevant: ["공공임대주택 활용 청년창업"], verdicts: {} },
  },
  {
    id: "E04",
    question: "중소기업 다닌 지 1년 됐어요. 목돈 모으는 데 도움 되는 청년 정책 있나요?",
    profile: { age: 28, sggCode: SEOUL_GANGNAM, job: EMPLOYED, school: COLLEGE_GRAD, marital: SINGLE, householdSize: 1, incomeBand: "2천~3천만 원", housing: "무주택" },
    // 라벨 초안(log/041): 청년 자산형성 정책. 첫 실행 후보(일자리·재직자)에는 없었다. 온통청년에 이 이름으로 있는지는 확인 전
    expect: { major: ["복지문화", "일자리"], minor: ["취약계층 및 금융지원", "재직자", null], relevant: ["청년도약계좌"], verdicts: {} },
  },
  {
    id: "E05",
    question: "전세로 이사 가려는데 전세 대출 이자 지원 받을 수 있는지 궁금해요.",
    profile: { age: 30, sggCode: SEOUL_JONGNO, job: EMPLOYED, school: COLLEGE_GRAD, marital: SINGLE, householdSize: 1, incomeBand: "3천~4천만 원", housing: "무주택" },
    // 라벨 초안(log/041): 첫 실행 후보에서 전세 대출·이자와 직접 관련된 것
    expect: { major: ["주거"], minor: ["전월세 및 주거급여 지원", null], relevant: ["청년 전월세 대출보증", "청년전용 저리대출상품"], verdicts: {} },
  },
  {
    id: "E06",
    question: "취업 준비하면서 자격증 학원을 다니려는데 학원비 지원해 주는 게 있나요?",
    profile: { age: 25, sggCode: BUSAN_HAEUNDAE, job: UNEMPLOYED, school: COLLEGE_GRAD, marital: SINGLE, householdSize: 2, incomeBand: "2천만 원 미만", housing: "모름" },
    // 라벨 초안(log/041): E01 실행 카드에 있던 자격증 지원. 첫 실행은 대분류 "교육"으로 찾아 후보 2건(온라인 강좌)뿐이었다
    expect: { major: ["교육", "일자리"], minor: ["교육비지원", "미래역량강화", "취업", null], relevant: ["국가기술자격 응시료"], verdicts: {} },
  },
  {
    id: "E07",
    question: "요즘 많이 우울해서 심리 상담을 받아 보고 싶어요. 청년 지원이 있나요?",
    profile: { age: 24, sggCode: SEOUL_JONGNO, job: UNEMPLOYED, school: IN_COLLEGE, marital: SINGLE, householdSize: 3, incomeBand: "모름", housing: "모름" },
    expect: { major: ["복지문화"], minor: ["건강"], relevant: [], verdicts: {} },
  },
  {
    id: "E08",
    question: "공연이나 전시 보는 걸 좋아하는데 청년 문화생활 지원 같은 거 있어요?",
    profile: { age: 23, sggCode: BUSAN_HAEUNDAE, job: UNEMPLOYED, school: IN_COLLEGE, marital: SINGLE, householdSize: 4, incomeBand: "모름", housing: "모름" },
    expect: { major: ["복지문화"], minor: ["문화활동"], relevant: [], verdicts: {} },
  },
  {
    id: "E09",
    question: "지방에서 서울로 대학을 왔는데 싸게 지낼 수 있는 기숙사 같은 데 있나요?",
    profile: { age: 20, sggCode: SEOUL_JONGNO, job: UNEMPLOYED, school: IN_COLLEGE, marital: SINGLE, householdSize: 1, incomeBand: "2천만 원 미만", housing: "무주택" },
    // 라벨 초안(log/041): 첫 실행 후보 3건 중 학생 기숙사와 관련된 것
    expect: { major: ["주거"], minor: ["기숙사", "주택 및 거주지", null], relevant: ["대학생 연합생활관", "기숙사형 청년주택"], verdicts: {} },
  },
  {
    id: "E10",
    question: "청년 정책에 의견을 내거나 직접 참여할 수 있는 활동이 있나요?",
    profile: { age: 26, sggCode: SEOUL_GANGNAM, job: EMPLOYED, school: COLLEGE_GRAD, marital: SINGLE, householdSize: 1, incomeBand: "2천~3천만 원", housing: "무주택" },
    expect: { major: ["참여권리"], minor: ["청년참여", null], relevant: [], verdicts: {} },
  },
];
