// 지역 코드. 질문에서 뽑은 지역 이름을 시군구 코드로 바꾸고(D24), 지역을 모를 때 전국 정책만 고른다.
// 지금은 서울 25개 구만 둔다. 다른 시도는 공식 법정동코드 파일로 채운다(T9, 코드가 바뀌어 기억으로 쓰지 않는다).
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

export const regionName = (code: string): string | null => {
  const gu = SEOUL_GU.find(([c]) => c === code)?.[1];
  return gu ? `서울 ${gu}` : null;
};

/**
 * 전국 대상 정책을 고르는 코드 셋(서울 종로구·부산 중구·제주시). 정책 DB에서 셋을 모두 가진 정책 509건이
 * 대상 시군구가 200곳 이상인 정책 509건과 정확히 같았다(2026-12-06 읽기 전용 SQL, log/056).
 */
export const NATIONWIDE_PROBE = ["11110", "26110", "50110"] as const;

export const isNationwide = (p: Pick<Policy, "regionCodes">): boolean => NATIONWIDE_PROBE.every((c) => p.regionCodes.includes(c));
