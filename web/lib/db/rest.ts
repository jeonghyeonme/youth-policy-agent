// Supabase(PostgREST) 호출. 적재 스크립트 전용이라 secret 키를 쓴다(서버·브라우저 코드에서 쓰지 않는다).
// 새 키(sb_secret_…)는 apikey 헤더만 보내면 게이트웨이가 service_role로 바꾼다. 예전 JWT 키는 Authorization에도 넣는다.
import type { PolicyRow } from "./policies.ts";

export type Db = { url: string; key: string };

const headers = ({ key }: Db, extra: Record<string, string> = {}): Record<string, string> => ({
  apikey: key,
  ...(key.startsWith("sb_") ? {} : { Authorization: `Bearer ${key}` }),
  "Content-Type": "application/json",
  ...extra,
});

/** 실패해도 응답 본문(데이터가 섞일 수 있다)이 아니라 상태 코드만 알린다 */
const check = async (res: Response, what: string): Promise<Response> => {
  if (!res.ok) throw new Error(`Supabase ${what} HTTP ${res.status}`);
  return res;
};

const table = (db: Db) => `${db.url.replace(/\/$/, "")}/rest/v1/policies`;

export const countRows = async (db: Db, fetchImpl: typeof fetch = fetch): Promise<number> => {
  const res = await check(await fetchImpl(`${table(db)}?select=id`, { method: "HEAD", headers: headers(db, { Prefer: "count=exact" }) }), "count");
  const total = Number(res.headers.get("content-range")?.split("/")[1]);
  if (!Number.isFinite(total)) throw new Error("Supabase count: content-range를 읽지 못했다");
  return total;
};

/** id가 같으면 덮어쓴다. 여러 번 돌려도 같은 결과다 */
export const upsertRows = async (db: Db, rows: readonly PolicyRow[], fetchImpl: typeof fetch = fetch, batch = 200): Promise<void> => {
  for (let i = 0; i < rows.length; i += batch) {
    await check(
      await fetchImpl(`${table(db)}?on_conflict=id`, {
        method: "POST",
        headers: headers(db, { Prefer: "resolution=merge-duplicates,return=minimal" }),
        body: JSON.stringify(rows.slice(i, i + batch)),
      }),
      "upsert",
    );
  }
};

/** 이번 적재에서 받지 못한(원본에서 사라진) 행을 지운다. 지운 수를 돌려준다 */
export const deleteOlderThan = async (db: Db, syncedAt: string, fetchImpl: typeof fetch = fetch): Promise<number> => {
  const res = await check(
    await fetchImpl(`${table(db)}?synced_at=lt.${encodeURIComponent(syncedAt)}`, { method: "DELETE", headers: headers(db, { Prefer: "return=representation" }) }),
    "delete",
  );
  return ((await res.json()) as unknown[]).length;
};
