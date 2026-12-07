// 서버가 정책 DB(D18)에서 정책을 읽는다. 공개 읽기 전용 키(publishable)를 쓴다. 쓰기 권한이 없다(log/045).
// 온통청년 API와 같은 PolicyQuery를 받아 같은 PolicyPage를 돌려준다. 그래서 질문 처리(answer·reJudge)는 그대로다.
// 보내는 값은 시군구 코드와 코드정의서 분류 값뿐이다(AGENTS.md "개인정보").
// 정책 키워드로는 거르지 않는다. 같은 종류 정책에도 키워드가 들쭉날쭉 붙어 있어(청년 월세 지원: 보조금·주거지원) 거르면 맞는 정책이 빠진다(log/048).
// 키워드는 순위에서만 쓴다(rank.ts: 키워드 일치가 먼저).
import { MAJOR_NAMES, MINOR_NAMES } from "../llm/vocab.ts";
import type { Major, Minor } from "../llm/vocab.ts";
import { createTtlCache } from "../sources/cache.ts";
import { cacheKey } from "../sources/youthcenter.ts";
import type { PolicyPage, PolicyQuery } from "../sources/youthcenter.ts";
import { fromRow } from "./policies.ts";
import type { PolicyRow } from "./policies.ts";
import type { Db } from "./rest.ts";

/** 이번 실행 시간 상한(60초) 안에서 넉넉히 */
const TIMEOUT_MS = 8_000;
/** Supabase REST 기본 최대 행 수. 지역 + 분류로 좁히면 이보다 훨씬 적다(종로구 전체 817건, log/046) */
const LIMIT = 1000;

/** DB 읽기 실패. 메시지에 응답 본문·키를 넣지 않는다 */
export class DbError extends Error {}

/** PostgREST 배열 리터럴. 값을 큰따옴표로 감싼다(가운뎃점·공백이 든 이름) */
const arrayLiteral = (values: readonly string[]): string => `{${values.map((v) => `"${v.replace(/["\\\\]/g, "\\\\$&")}"`).join(",")}}`;

const namesOf = <K extends string>(table: Readonly<Record<K, readonly string[]>>, value: string | undefined): readonly string[] | null =>
  value === undefined ? null : (table[value as K] ?? [value]);

export const buildQueryUrl = (db: Pick<Db, "url">, q: PolicyQuery): string => {
  const params = new URLSearchParams({ select: "*", closed: "is.false", limit: String(LIMIT) });
  if (q.zipCd) params.set("region_codes", `cs.${arrayLiteral([q.zipCd])}`);
  const majors = namesOf<Major>(MAJOR_NAMES, q.lclsfNm);
  if (majors) params.set("majors", `ov.${arrayLiteral(majors)}`);
  const minors = namesOf<Minor>(MINOR_NAMES, q.mclsfNm);
  if (minors) params.set("minors", `ov.${arrayLiteral(minors)}`);
  return `${db.url.replace(/\/$/, "")}/rest/v1/policies?${params}`;
};

const cache = createTtlCache<PolicyPage>(10 * 60_000);

export const dbPolicies =
  (db: Db, fetchImpl: typeof fetch = fetch) =>
  async (q: PolicyQuery): Promise<PolicyPage> => {
    const key = cacheKey(q);
    const hit = cache.get(key);
    if (hit) return hit;
    let res: Response;
    try {
      res = await fetchImpl(buildQueryUrl(db, q), {
        headers: { apikey: db.key, ...(db.key.startsWith("sb_") ? {} : { Authorization: `Bearer ${db.key}` }) },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new DbError(e instanceof Error && e.name === "TimeoutError" ? "정책 DB 시간 초과" : "정책 DB 연결 실패");
    }
    if (!res.ok) throw new DbError(`정책 DB HTTP ${res.status}`);
    const rows = (await res.json().catch(() => null)) as PolicyRow[] | null;
    if (!Array.isArray(rows)) throw new DbError("정책 DB 응답 형식이 예상과 다르다");
    const page = { total: rows.length, policies: rows.map(fromRow) };
    cache.set(key, page);
    return page;
  };

/** 유사 검색 요청(D25). LLM이 뽑은 단어와 시군구 코드뿐이다. 질문 원문은 넣지 않는다 */
export type SimilarQuery = { terms: readonly string[]; zipCd: string };

/** 유사 검색으로 더 가져올 최대 수. 판정에는 여전히 순위 상위 몇 건만 간다 */
export const SIMILAR_ROWS = 20;

export const buildSimilarRequest = (db: Pick<Db, "url">, q: SimilarQuery): { url: string; body: string } => ({
  url: `${db.url.replace(/\/$/, "")}/rest/v1/rpc/similar_policies`,
  body: JSON.stringify({ terms: q.terms, zip: q.zipCd, max_rows: SIMILAR_ROWS }),
});

const similarCache = createTtlCache<PolicyPage>(10 * 60_000);

/** 정책 DB의 similar_policies 함수(마이그레이션 20261206150000)를 부른다. 실패하면 DbError */
export const dbSimilar =
  (db: Db, fetchImpl: typeof fetch = fetch) =>
  async (q: SimilarQuery): Promise<PolicyPage> => {
    const key = JSON.stringify([q.zipCd, [...q.terms].sort()]);
    const hit = similarCache.get(key);
    if (hit) return hit;
    const { url, body } = buildSimilarRequest(db, q);
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: { apikey: db.key, "Content-Type": "application/json", ...(db.key.startsWith("sb_") ? {} : { Authorization: `Bearer ${db.key}` }) },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new DbError(e instanceof Error && e.name === "TimeoutError" ? "유사 검색 시간 초과" : "유사 검색 연결 실패");
    }
    if (!res.ok) throw new DbError(`유사 검색 HTTP ${res.status}`);
    const rows = (await res.json().catch(() => null)) as PolicyRow[] | null;
    if (!Array.isArray(rows)) throw new DbError("유사 검색 응답 형식이 예상과 다르다");
    const page = { total: rows.length, policies: rows.map(fromRow) };
    similarCache.set(key, page);
    return page;
  };
