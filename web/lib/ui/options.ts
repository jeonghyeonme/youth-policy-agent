// 화면 선택지(D10: 사용자 값은 선택지로만 받는다). 값은 api/chat 요청 형식(D14) 그대로다.
import { HOUSING, INCOME_BANDS } from "../chat/types.ts";
import { codesOf } from "../policy/codes.ts";

export type Option = { value: string; label: string };

/** 서버 검증 범위(15~49세)와 같다 */
export const AGES: number[] = Array.from({ length: 35 }, (_, i) => 15 + i);

/**
 * 시군구 5자리 법정동 코드. 지금은 서울 25개 구만 둔다.
 * 다른 시도는 공식 법정동코드 파일로 채운다(2026년 광주·전남 통합 등 코드가 바뀌어 기억으로 쓰지 않는다).
 */
export const REGIONS: { sido: string; items: Option[] }[] = [
  {
    sido: "서울특별시",
    items: [
      ["11110", "종로구"], ["11140", "중구"], ["11170", "용산구"], ["11200", "성동구"], ["11215", "광진구"],
      ["11230", "동대문구"], ["11260", "중랑구"], ["11290", "성북구"], ["11305", "강북구"], ["11320", "도봉구"],
      ["11350", "노원구"], ["11380", "은평구"], ["11410", "서대문구"], ["11440", "마포구"], ["11470", "양천구"],
      ["11500", "강서구"], ["11530", "구로구"], ["11545", "금천구"], ["11560", "영등포구"], ["11590", "동작구"],
      ["11620", "관악구"], ["11650", "서초구"], ["11680", "강남구"], ["11710", "송파구"], ["11740", "강동구"],
    ].map(([value, label]) => ({ value, label })),
  },
];

const fromCodes = (prefix: string): Option[] => codesOf(prefix).map(([value, label]) => ({ value, label }));

export const JOBS: Option[] = fromCodes("0013");
export const SCHOOLS: Option[] = fromCodes("0049");
export const MARITAL: Option[] = fromCodes("0055");
export const INCOMES: Option[] = INCOME_BANDS.map((v) => ({ value: v, label: v }));
export const HOUSINGS: Option[] = HOUSING.map((v) => ({ value: v, label: v }));
export const HOUSEHOLDS: Option[] = [1, 2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: n === 6 ? "6명 이상" : `${n}명` }));
