// 정책 DB(D18) 한 행 ↔ Policy. 적재 스크립트가 toRow로 쓰고, 서버가 DB를 읽을 때 fromRow로 되돌린다.
// 열 정의는 web/supabase/migrations/20261203120000_policies.sql과 같다.
import { createHash } from "node:crypto";
import type { Policy } from "../policy/types.ts";

export type PolicyRow = {
  id: string;
  name: string;
  keywords: string[];
  summary: string;
  support: string;
  operator: string;
  majors: string[];
  minors: string[];
  region_codes: string[];
  age_min: number | null;
  age_max: number | null;
  job_codes: string[];
  school_codes: string[];
  marital_codes: string[];
  special_codes: string[];
  closed: boolean;
  apply_end: string | null;
  views: number;
  income_note: string;
  extra_qualification: string;
  excluded: string;
  apply_method: string;
  url: string;
  modified_at: string;
  content_hash: string;
  synced_at: string;
};

/** 로컬 날짜 0시 Date ↔ "YYYY-MM-DD". 시간대가 바뀌어도 날짜가 밀리지 않게 로컬 값으로 만든다 */
const toDate = (d: Date | null): string | null =>
  d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : null;
const fromDate = (s: string | null): Date | null => {
  if (!s) return null;
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};

type Content = Omit<PolicyRow, "content_hash" | "synced_at">;

const content = (p: Policy): Content => ({
  id: p.id,
  name: p.name,
  keywords: p.keywords,
  summary: p.summary,
  support: p.support,
  operator: p.operator,
  majors: p.majors,
  minors: p.minors,
  region_codes: p.regionCodes,
  age_min: p.age?.min ?? null,
  age_max: p.age?.max ?? null,
  job_codes: p.jobCodes,
  school_codes: p.schoolCodes,
  marital_codes: p.maritalCodes,
  special_codes: p.specialCodes,
  closed: p.closed,
  apply_end: toDate(p.applyEnd),
  views: p.views,
  income_note: p.incomeNote,
  extra_qualification: p.extraQualification,
  excluded: p.excluded,
  apply_method: p.applyMethod,
  url: p.url,
  modified_at: p.modifiedAt,
});

/** 조회수(views)는 매일 바뀌므로 해시에 넣지 않는다. 내용이 바뀐 정책만 골라 다시 처리하려는 값이다 */
export const contentHash = (c: Content): string => createHash("sha256").update(JSON.stringify({ ...c, views: undefined })).digest("hex");

export const toRow = (p: Policy, syncedAt: string): PolicyRow => {
  const c = content(p);
  return { ...c, content_hash: contentHash(c), synced_at: syncedAt };
};

export const fromRow = (r: PolicyRow): Policy => ({
  id: r.id,
  name: r.name,
  keywords: r.keywords,
  summary: r.summary,
  support: r.support,
  operator: r.operator,
  majors: r.majors,
  minors: r.minors,
  modifiedAt: r.modified_at,
  regionCodes: r.region_codes,
  age: r.age_min !== null && r.age_max !== null ? { min: r.age_min, max: r.age_max } : null,
  jobCodes: r.job_codes,
  schoolCodes: r.school_codes,
  maritalCodes: r.marital_codes,
  specialCodes: r.special_codes,
  closed: r.closed,
  applyEnd: fromDate(r.apply_end),
  views: r.views,
  incomeNote: r.income_note,
  extraQualification: r.extra_qualification,
  excluded: r.excluded,
  applyMethod: r.apply_method,
  url: r.url,
});

/**
 * 원본에서 사라진 행을 지워도 되는지. 온통청년이 일부만 돌려준 날(장애) DB를 비우지 않도록,
 * 이번에 받은 건수가 지금 DB 건수의 절반보다 적으면 지우지 않는다.
 */
export const safeToPrune = (fetched: number, existing: number): boolean => fetched > 0 && fetched >= existing / 2;
