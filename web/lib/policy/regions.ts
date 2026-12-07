// 지역 코드. 질문에서 뽑은 지역 이름을 코드로 바꾸고(D24), 지역을 모를 때 전국 정책만 고른다.
// 구까지 아는 것은 서울 25개 구다. 다른 곳은 시·도까지만 받는다(log/067). 시·도의 시군구 코드는 기억으로 쓰지 않고
// 정책 DB에 실제로 들어 있는 코드를 모았다(2026-12-07 읽기 전용 SQL). 광주·전남은 DB에서 "전남광주통합특별시"(12xxx)로 합쳐져 있어 코드 묶음으로 나눈다.
import type { Policy } from "./types.ts";

export const SEOUL_GU: readonly (readonly [code: string, name: string])[] = [
  ["11110", "종로구"], ["11140", "중구"], ["11170", "용산구"], ["11200", "성동구"], ["11215", "광진구"],
  ["11230", "동대문구"], ["11260", "중랑구"], ["11290", "성북구"], ["11305", "강북구"], ["11320", "도봉구"],
  ["11350", "노원구"], ["11380", "은평구"], ["11410", "서대문구"], ["11440", "마포구"], ["11470", "양천구"],
  ["11500", "강서구"], ["11530", "구로구"], ["11545", "금천구"], ["11560", "영등포구"], ["11590", "동작구"],
  ["11620", "관악구"], ["11650", "서초구"], ["11680", "강남구"], ["11710", "송파구"], ["11740", "강동구"],
];

/** "마포구", "서울 마포구", "마포" 모두 받는다. 서울 구가 아니면 null */
export const seoulGuCode = (name: unknown): string | null => {
  if (typeof name !== "string") return null;
  const n = name.replace(/서울(특별시|시)?/, "").replace(/\s+/g, "");
  if (n.length < 1) return null;
  return SEOUL_GU.find(([, gu]) => gu === n || gu === `${n}구`)?.[0] ?? null;
};

/** 시·도. code는 사용자 조건에 담는 2자리 값이다(광주 29·전남 46은 통합 전 시·도 코드). codes는 그 시·도의 시군구 코드, 첫 코드는 조회용(queryCode) */
type Sido = { code: string; name: string; aliases: readonly string[]; codes: readonly string[] };

const range = (prefix: string, tails: string): string[] => tails.split(" ").map((t) => prefix + t);

export const SIDO: readonly Sido[] = [
  { code: "11", name: "서울", aliases: ["서울특별시", "서울시"], codes: SEOUL_GU.map(([c]) => c) },
  { code: "26", name: "부산", aliases: ["부산광역시", "부산시"], codes: range("26", "110 140 170 200 230 260 290 320 350 380 410 440 470 500 530 710") },
  { code: "27", name: "대구", aliases: ["대구광역시", "대구시"], codes: range("27", "110 140 170 200 230 260 290 710 720") },
  { code: "28", name: "인천", aliases: ["인천광역시", "인천시"], codes: range("28", "177 110 125 140 155 185 200 237 245 260 275 290 710 720") },
  { code: "29", name: "광주", aliases: ["광주광역시", "광주시"], codes: range("12", "210 240 270 300 330") },
  { code: "30", name: "대전", aliases: ["대전광역시", "대전시"], codes: range("30", "110 140 170 200 230") },
  { code: "31", name: "울산", aliases: ["울산광역시", "울산시"], codes: range("31", "110 140 170 200 710") },
  { code: "36", name: "세종", aliases: ["세종특별자치시", "세종시"], codes: ["36110"] },
  { code: "41", name: "경기", aliases: ["경기도"], codes: range("41", "150 111 113 115 117 131 133 135 171 173 192 194 196 210 220 250 271 273 281 285 287 290 310 360 370 390 410 430 450 461 463 465 480 500 550 570 590 591 593 595 597 610 630 650 670 800 820 830") },
  { code: "51", name: "강원", aliases: ["강원도", "강원특별자치도"], codes: range("51", "110 130 150 170 190 210 230 720 730 750 760 770 780 790 800 810 820 830") },
  { code: "43", name: "충북", aliases: ["충청북도"], codes: range("43", "111 112 113 114 130 150 720 730 740 745 750 760 770 800") },
  { code: "44", name: "충남", aliases: ["충청남도"], codes: range("44", "150 130 131 133 180 200 210 230 250 270 710 760 770 790 800 810 825") },
  { code: "52", name: "전북", aliases: ["전라북도", "전북특별자치도"], codes: range("52", "111 113 130 140 180 190 210 710 720 730 740 750 770 790 800") },
  { code: "46", name: "전남", aliases: ["전라남도"], codes: range("12", "710 110 130 150 170 190 720 730 740 750 760 770 780 790 800 810 820 830 840 850 860 870") },
  { code: "47", name: "경북", aliases: ["경상북도"], codes: range("47", "170 111 113 130 150 190 210 230 250 280 290 730 750 760 770 820 830 840 850 900 920 930 940") },
  { code: "48", name: "경남", aliases: ["경상남도"], codes: range("48", "121 123 125 127 129 170 220 240 250 270 310 330 720 730 740 820 840 850 860 870 880 890") },
  { code: "50", name: "제주", aliases: ["제주도", "제주특별자치도"], codes: range("50", "110 130") },
];

const sidoOf = (code: string): Sido | undefined => SIDO.find((s) => s.code === code);

/** "부산", "부산광역시", "경기도" 등 시·도 이름을 2자리 코드로. 아니면 null */
export const sidoCode = (name: unknown): string | null => {
  if (typeof name !== "string") return null;
  const n = name.replace(/\s+/g, "");
  return SIDO.find((s) => s.name === n || s.aliases.includes(n))?.code ?? null;
};

/** 사는 곳 이름 → 코드. 서울 구면 5자리, 시·도면 2자리 */
export const regionCode = (name: unknown): string | null => seoulGuCode(name) ?? sidoCode(name);

export const regionName = (code: string): string | null => {
  const gu = SEOUL_GU.find(([c]) => c === code)?.[1];
  return gu ? `서울 ${gu}` : (sidoOf(code)?.name ?? null);
};

/**
 * 시·도 전체 대상으로 보는 비율. 정책 DB에서 시·도 코드와 겹치는 정책은 1~6곳만 가진 것(구·군 정책)과 거의 전부를 가진 것으로 갈렸다.
 * 인천은 구 개편으로 옛 코드·새 코드가 함께 있어 전체 정책도 14곳 중 9곳만 가져서 "전부"가 아니라 비율로 본다(log/067).
 */
const SIDO_WIDE = 0.6;

/**
 * 정책 DB·온통청년에 보낼 시군구 코드. 각 시·도 codes의 첫 코드는 시·도 전체 정책이 모두 가진 코드로 골랐다
 * (2026-12-07 SQL: 인천 첫 코드 28110은 시 전체 정책 851건 중 849건에 없어서 28177로 바꿨다. 경기·충남·전남·경북도 같은 식).
 */
export const queryCode = (code: string): string => sidoOf(code)?.codes[0] ?? code;

/** 이 지역 사람이 받을 수 있는 정책인가. 지역을 모르면 전국 정책, 시·도만 알면 시·도 전체(또는 전국) 정책, 서울 구면 그 구를 가진 정책 */
export const inRegion = (p: Pick<Policy, "regionCodes">, region?: string): boolean => {
  if (region === undefined) return isNationwide(p);
  const sido = sidoOf(region);
  if (!sido) return p.regionCodes.some((c) => c.startsWith(region));
  const have = sido.codes.filter((c) => p.regionCodes.includes(c)).length;
  return have >= sido.codes.length * SIDO_WIDE;
};

/**
 * 전국 대상 정책을 고르는 코드 셋(서울 종로구·부산 중구·제주시). 정책 DB에서 셋을 모두 가진 정책 509건이
 * 대상 시군구가 200곳 이상인 정책 509건과 정확히 같았다(2026-12-06 읽기 전용 SQL, log/056).
 */
export const NATIONWIDE_PROBE = ["11110", "26110", "50110"] as const;

export const isNationwide = (p: Pick<Policy, "regionCodes">): boolean => NATIONWIDE_PROBE.every((c) => p.regionCodes.includes(c));
