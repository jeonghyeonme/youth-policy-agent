// 평가 세트(D22, D23). 질문 10개와 단계별 정답. 사용자는 모두 가상 인물이다.
// relevant·verdicts가 빈 질문은 아직 라벨 전이다. 첫 실행 결과(candidates)를 읽고 채운다(experiments/eval/README.md).
// relevant는 실행 결과를 보고 단 초안이다(log/041·048·051). E03~E10 판정 정답은 정책 원문으로 정했다(log/051). E04는 찾기 라벨 전.
import type { ChatRequest } from "../chat/types.ts";
import type { Major, Minor } from "../llm/vocab.ts";
import type { Verdict } from "../policy/types.ts";

/**
 * 조건을 주는 방식(log/058). full: 조건을 다 채워 보낸다(D24 전 방식). text: 저장된 조건 없이 질문 글에만 조건이 있다(D24 실제 사용).
 * partial: 일부만 저장돼 있고 나머지는 글에 있다. 예전 질문(E01~E10)은 full이다.
 */
export type ConditionMode = "full" | "text" | "partial";

export type EvalCase = {
  id: string;
  question: string;
  profile: ChatRequest["profile"];
  /** 없으면 full */
  mode?: ConditionMode;
  expect: {
    /** 조건 뽑기: 질문 글에 든 조건(코드 값). 있으면 응답 조건과 비교해 채점한다 */
    profile?: ChatRequest["profile"];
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
    expect: {
      major: ["일자리"],
      minor: ["창업"],
      relevant: ["공공임대주택 활용 청년창업"],
      // 판정 정답(log/051): 정책 원문(정책 DB)으로 LLM 판정을 보기 전에 정했다. 유망청년창업기업 보증은 창업 후 기업이 신청해 애매해 뺐다
      verdicts: {
        "청년 창업자 세무정보 제공": "가능",
        "공공임대주택 활용 청년창업": "확인 필요",
        "대학창업보육센터 운영지원": "확인 필요",
        "정기 세무조사 유예": "불가",
      },
    },
  },
  {
    id: "E04",
    question: "중소기업 다닌 지 1년 됐어요. 목돈 모으는 데 도움 되는 청년 정책 있나요?",
    profile: { age: 28, sggCode: SEOUL_GANGNAM, job: EMPLOYED, school: COLLEGE_GRAD, marital: SINGLE, householdSize: 1, incomeBand: "2천~3천만 원", housing: "무주택" },
    // 청년도약계좌는 DB에 있지만 신청이 2025-12-05에 끝나 후보에서 빠지는 게 맞다(log/048). 찾기 정답은 라벨 전으로 되돌렸다
    expect: {
      major: ["복지문화", "일자리"],
      minor: ["취약계층 및 금융지원", "재직자", null],
      relevant: [],
      // 판정 정답(log/051). 취업날개는 재직자가 쓸 수 있는지 원문이 애매해 뺐다
      verdicts: {
        "서울형 강소기업 육성": "불가",
        "서울형 청년인턴 직무캠프": "확인 필요",
        "청년취업사관학교": "가능",
        "돌봄보조 인력": "확인 필요",
      },
    },
  },
  {
    id: "E05",
    question: "전세로 이사 가려는데 전세 대출 이자 지원 받을 수 있는지 궁금해요.",
    profile: { age: 30, sggCode: SEOUL_JONGNO, job: EMPLOYED, school: COLLEGE_GRAD, marital: SINGLE, householdSize: 1, incomeBand: "3천~4천만 원", housing: "무주택" },
    // 라벨 초안(log/041): 첫 실행 후보에서 전세 대출·이자와 직접 관련된 것
    expect: {
      major: ["주거"],
      minor: ["전월세 및 주거급여 지원", null],
      relevant: ["청년 전월세 대출보증", "청년전용 저리대출상품"],
      // 판정 정답(log/051). 씨앗펀드는 국민연금 가입 여부를 말하지 않아 확인 필요
      verdicts: {
        "청년전용 보증부 월세대출": "가능",
        "신생아 특례": "불가",
        "청년 전월세 대출보증": "가능",
        "청년전용 저리대출상품": "가능",
        "청년주거 씨앗펀드": "확인 필요",
      },
    },
  },
  {
    id: "E06",
    question: "취업 준비하면서 자격증 학원을 다니려는데 학원비 지원해 주는 게 있나요?",
    profile: { age: 25, sggCode: BUSAN_HAEUNDAE, job: UNEMPLOYED, school: COLLEGE_GRAD, marital: SINGLE, householdSize: 2, incomeBand: "2천만 원 미만", housing: "모름" },
    // 라벨 초안(log/041): E01 실행 카드에 있던 자격증 지원. 첫 실행은 대분류 "교육"으로 찾아 후보 2건(온라인 강좌)뿐이었다
    expect: {
      major: ["교육", "일자리"],
      minor: ["교육비지원", "미래역량강화", "취업", null],
      relevant: ["국가기술자격 응시료"],
      // 판정 정답(log/051). 녹색 융합기술은 대학원·특성화고가 사업계획을 내는 기관 사업
      verdicts: {
        "바이오전문인력양성": "가능",
        "청년귀농 장기교육": "확인 필요",
        "반도체특성화대학": "확인 필요",
        "청년도약 인재양성 부트캠프": "가능",
        "녹색 융합기술 인재 양성": "불가",
      },
    },
  },
  {
    id: "E07",
    question: "요즘 많이 우울해서 심리 상담을 받아 보고 싶어요. 청년 지원이 있나요?",
    profile: { age: 24, sggCode: SEOUL_JONGNO, job: UNEMPLOYED, school: IN_COLLEGE, marital: SINGLE, householdSize: 3, incomeBand: "모름", housing: "모름" },
    expect: {
      major: ["복지문화"],
      minor: ["건강"],
      // 찾기·판정 정답(log/051). 심리상담 바우처는 기관 의뢰서·검진 결과가 있어야 해서 확인 필요
      relevant: ["26년 정신건강 심리상담 바우처"],
      verdicts: {
        "고립·은둔 청년 대상": "확인 필요",
        "26년 정신건강 심리상담 바우처": "확인 필요",
        "구 전국민 마음투자": "확인 필요",
        "청년 자살시도자 치료비": "확인 필요",
        "자살예방상담지원 AI 개발": "불가",
      },
    },
  },
  {
    id: "E08",
    question: "공연이나 전시 보는 걸 좋아하는데 청년 문화생활 지원 같은 거 있어요?",
    profile: { age: 23, sggCode: BUSAN_HAEUNDAE, job: UNEMPLOYED, school: IN_COLLEGE, marital: SINGLE, householdSize: 4, incomeBand: "모름", housing: "모름" },
    expect: {
      major: ["복지문화"],
      minor: ["문화활동"],
      relevant: ["국립 문화시설 청년할인"],
      // 판정 정답(log/051). 부산온나청년패스는 부산 외 주민등록 청년만. IFWY는 신청이 2026-10-08에 끝났다(원문)
      verdicts: {
        "부산온나청년패스": "불가",
        "국립 문화시설 청년할인": "가능",
        "천원의 아침밥": "확인 필요",
        "발달 장애인 문화예술학교": "확인 필요",
        "IFWY 은평 컨퍼런스": "불가",
      },
    },
  },
  {
    id: "E09",
    question: "지방에서 서울로 대학을 왔는데 싸게 지낼 수 있는 기숙사 같은 데 있나요?",
    profile: { age: 20, sggCode: SEOUL_JONGNO, job: UNEMPLOYED, school: IN_COLLEGE, marital: SINGLE, householdSize: 1, incomeBand: "2천만 원 미만", housing: "무주택" },
    // 라벨 초안(log/041): 첫 실행 후보 3건 중 학생 기숙사와 관련된 것
    expect: {
      major: ["주거"],
      minor: ["기숙사", "주택 및 거주지", null],
      relevant: ["대학생 연합생활관", "기숙사형 청년주택"],
      // 판정 정답(log/051). 기숙사형 청년주택은 부모 소득 기준이 있어 확인 필요
      verdicts: {
        "기숙사형 청년주택": "확인 필요",
        "청년안심주택 공급": "확인 필요",
        "귀환 청년 주거지원": "확인 필요",
        "찾아가는 청년주거 상담소": "가능",
        "한지붕세대공감": "가능",
      },
    },
  },
  {
    id: "E10",
    question: "청년 정책에 의견을 내거나 직접 참여할 수 있는 활동이 있나요?",
    profile: { age: 26, sggCode: SEOUL_GANGNAM, job: EMPLOYED, school: COLLEGE_GRAD, marital: SINGLE, householdSize: 1, incomeBand: "2천~3천만 원", housing: "무주택" },
    expect: {
      major: ["참여권리"],
      minor: ["청년참여", null],
      relevant: ["서울시 위원회 청년위촉"],
      // 판정 정답(log/051). 참여 포인트제는 2028년 시행 목표, 울산 동구 행사는 2026-09-19에 끝났다(원문)
      verdicts: {
        "서울시 위원회 청년위촉": "확인 필요",
        "청년정책 참여 포인트제": "불가",
        "청년보좌역제도": "확인 필요",
        "울산 동구 청년의 날": "불가",
        "청년정책조정위원회 전문위원회": "확인 필요",
      },
    },
  },
  // E11~E15(log/058): E01·E02·E06·E07·E09를 저장된 조건 없이 질문 글에만 조건을 넣은 버전. 찾기 정답은 원래 질문과 같다.
  // 판정 정답은 조건이 달라 원래 것을 쓸 수 없어 비워 둔다(라벨 전). 조건 뽑기 정답은 글에 분명히 있는 것만 적었다(초안).
  {
    id: "E11",
    mode: "text",
    question: "서울 종로구 사는 26살이고 대학 졸업했는데 아직 취업 못 했어요. 받을 수 있는 지원금 있어요?",
    profile: {},
    expect: {
      profile: { age: 26, sggCode: SEOUL_JONGNO, job: UNEMPLOYED, school: COLLEGE_GRAD },
      major: ["일자리"],
      minor: ["취업", null],
      relevant: ["취업날개", "게임사 프로젝트 현장교육", "청년일자리도약장려금", "돌봄보조 인력"],
      verdicts: {},
    },
  },
  {
    id: "E12",
    mode: "text",
    question: "종로구에서 첫 직장 다니면서 혼자 자취를 시작해요. 27살이고 연봉 3천인데 월세 지원 받을 수 있나요?",
    profile: {},
    expect: {
      profile: { age: 27, sggCode: SEOUL_JONGNO, job: EMPLOYED, householdSize: 1 },
      major: ["주거"],
      minor: ["전월세 및 주거급여 지원", "주택 및 거주지", null],
      relevant: ["청년 월세 지원", "청년주거 씨앗펀드", "전월세 안심계약"],
      verdicts: {},
    },
  },
  {
    // 서울 밖 지역은 뽑지 않는다(지역 표가 서울 25개 구뿐, regions.ts). 그래서 전국 정책만 찾는다
    id: "E13",
    mode: "text",
    question: "부산 해운대 사는 25살 취준생이에요. 자격증 학원을 다니려는데 학원비 지원해 주는 게 있나요?",
    profile: {},
    expect: {
      profile: { age: 25, job: UNEMPLOYED },
      major: ["교육", "일자리"],
      minor: ["교육비지원", "미래역량강화", "취업", null],
      relevant: ["국가기술자격 응시료"],
      verdicts: {},
    },
  },
  {
    id: "E14",
    mode: "text",
    question: "24살 대학생인데 요즘 많이 우울해서 심리 상담을 받아 보고 싶어요. 청년 지원이 있나요?",
    profile: {},
    expect: {
      profile: { age: 24, school: IN_COLLEGE },
      major: ["복지문화"],
      minor: ["건강"],
      relevant: ["26년 정신건강 심리상담 바우처"],
      verdicts: {},
    },
  },
  {
    id: "E15",
    mode: "text",
    question: "지방에서 서울로 대학을 온 20살 신입생이에요. 싸게 지낼 수 있는 기숙사 같은 데 있나요?",
    profile: {},
    expect: {
      profile: { age: 20, school: IN_COLLEGE },
      major: ["주거"],
      minor: ["기숙사", "주택 및 거주지", null],
      relevant: ["대학생 연합생활관", "기숙사형 청년주택"],
      verdicts: {},
    },
  },
];
