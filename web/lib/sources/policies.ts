// 정책을 어디서 가져올지 고른다. 정책 DB(D18) 설정이 있으면 DB, 없으면 온통청년 API(로컬 개발·DB 장애 대비).
// 유사 검색(D25)은 정책 DB에서만 하고, SIMILAR_SEARCH=on일 때만 켠다. 평가 세트로 나을 때만 켜기 위해서다.
import { dbPolicies, dbSimilar } from "../db/read.ts";
import type { SimilarQuery } from "../db/read.ts";
import { fetchPolicies } from "./youthcenter.ts";
import type { PolicyPage, PolicyQuery } from "./youthcenter.ts";

export type PolicySource = {
  kind: "db" | "api";
  fetch: (q: PolicyQuery) => Promise<PolicyPage>;
  /** 분야와 상관없이 LLM이 뽑은 단어로 더 찾는다. 꺼져 있으면 없다 */
  similar?: (q: SimilarQuery) => Promise<PolicyPage>;
};

export const policySourceFromEnv = (env: Record<string, string | undefined>): PolicySource | { error: string } => {
  if (env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY) {
    const db = { url: env.SUPABASE_URL, key: env.SUPABASE_PUBLISHABLE_KEY };
    return { kind: "db", fetch: dbPolicies(db), ...(env.SIMILAR_SEARCH === "on" && { similar: dbSimilar(db) }) };
  }
  const youthKey = env.YOUTHCENTER_API_KEY;
  if (youthKey) return { kind: "api", fetch: (q) => fetchPolicies(q, youthKey) };
  return { error: "SUPABASE_URL·SUPABASE_PUBLISHABLE_KEY 또는 YOUTHCENTER_API_KEY가 없다" };
};
