// 정책 DB(D18) 행 변환과 Supabase 호출. 실제 DB·API를 부르지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseResponse } from "../sources/youthcenter.ts";
import { readSample } from "../test/fixtures.ts";
import { contentHash, fromRow, safeToPrune, toRow } from "./policies.ts";
import { countRows, deleteOlderThan, upsertRows } from "./rest.ts";

const policies = ["A_list.json", "B_list.json"].flatMap((f) => parseResponse(readSample(`youthcenter/${f}`)).policies);
const AT = "2026-12-03T00:00:00.000Z";

test("저장 샘플 200건이 행으로 갔다가 그대로 Policy로 돌아온다(날짜·나이 제한 없음 포함)", () => {
  assert.equal(policies.length, 200);
  for (const p of policies) assert.deepEqual(fromRow(JSON.parse(JSON.stringify(toRow(p, AT)))), p, p.id);
  assert.ok(policies.some((p) => p.age === null) && policies.some((p) => p.applyEnd !== null));
});

test("행의 열 이름은 마이그레이션 SQL의 열과 같다", () => {
  const sql = readFileSync(join(import.meta.dirname, "../../supabase/migrations/20261203120000_policies.sql"), "utf8");
  const body = sql.slice(sql.indexOf("create table public.policies ("), sql.indexOf(");"));
  const columns = [...body.matchAll(/^\s{2}([a-z_]+) /gm)].map((m) => m[1]);
  assert.deepEqual(columns.sort(), Object.keys(toRow(policies[0], AT)).sort());
});

test("내용 해시는 내용이 같으면 같고, 조회수만 바뀌면 그대로, 내용이 바뀌면 달라진다", () => {
  const row = toRow(policies[0], AT);
  const c = Object.fromEntries(Object.entries(row).filter(([k]) => k !== "content_hash" && k !== "synced_at")) as Parameters<typeof contentHash>[0];
  assert.equal(contentHash(c), row.content_hash);
  assert.equal(contentHash({ ...c, views: c.views + 100 }), row.content_hash);
  assert.notEqual(contentHash({ ...c, support: c.support + "!" }), row.content_hash);
});

test("원본이 일부만 온 날은 지우지 않는다", () => {
  assert.equal(safeToPrune(4000, 4100), true);
  assert.equal(safeToPrune(1000, 4100), false);
  assert.equal(safeToPrune(0, 0), false);
  assert.equal(safeToPrune(10, 0), true);
});

const record = () => {
  const calls: { url: string; method: string; headers: Headers; body?: string }[] = [];
  const fake = (respond: (method: string) => Response) =>
    (async (url: string, init: RequestInit) => {
      calls.push({ url, method: String(init.method), headers: new Headers(init.headers), body: init.body ? String(init.body) : undefined });
      return respond(String(init.method));
    }) as typeof fetch;
  return { calls, fake };
};

test("Supabase 호출: 새 secret 키는 apikey 헤더에만, 덮어쓰기는 200건씩 id 기준, 삭제는 이번 적재보다 오래된 행만", async () => {
  const { calls, fake } = record();
  const db = { url: "https://ref.supabase.co/", key: "sb_secret_TEST" };
  const f = fake((m) => (m === "HEAD" ? new Response(null, { headers: { "content-range": "0-0/4100" } }) : m === "DELETE" ? Response.json([{}, {}]) : new Response(null, { status: 201 })));
  assert.equal(await countRows(db, f), 4100);
  await upsertRows(db, policies.map((p) => toRow(p, AT)), f);
  assert.equal(await deleteOlderThan(db, AT, f), 2);
  assert.deepEqual(calls.map((c) => c.method), ["HEAD", "POST", "DELETE"]);
  assert.equal(calls[1].url, "https://ref.supabase.co/rest/v1/policies?on_conflict=id");
  assert.equal(JSON.parse(calls[1].body!).length, 200);
  assert.match(calls[1].headers.get("prefer")!, /merge-duplicates/);
  assert.equal(calls[2].url, `https://ref.supabase.co/rest/v1/policies?synced_at=lt.${encodeURIComponent(AT)}`);
  for (const c of calls) {
    assert.equal(c.headers.get("apikey"), "sb_secret_TEST");
    assert.equal(c.headers.get("authorization"), null);
  }
});

test("예전 JWT 키는 Authorization에도 넣고, 실패하면 응답 본문 없이 상태 코드만 알린다", async () => {
  const { calls, fake } = record();
  const db = { url: "https://ref.supabase.co", key: "eyJ.legacy" };
  await assert.rejects(upsertRows(db, [toRow(policies[0], AT)], fake(() => new Response("row data 홍길동", { status: 400 }))), /^Error: Supabase upsert HTTP 400$/);
  assert.equal(calls[0].headers.get("authorization"), "Bearer eyJ.legacy");
});

// 서버가 정책 DB를 읽는 쪽(log/047)
import { buildQueryUrl, buildSimilarRequest, dbPolicies, DbError, dbSimilar, SIMILAR_ROWS } from "./read.ts";
import { MAJOR, MAJOR_NAMES, MINOR, MINOR_MAJOR, MINOR_NAMES } from "../llm/vocab.ts";
import { policySourceFromEnv } from "../sources/policies.ts";

test("분류 이름 표: LLM이 고르는 값마다 예전 이름을 포함하고, 바뀐 이름은 DB에서 확인한 글자 그대로다(log/046)", () => {
  for (const m of MAJOR) assert.ok(MAJOR_NAMES[m].includes(m), m);
  for (const m of MINOR) assert.ok(MINOR_NAMES[m].includes(m), m);
  const hex = (s: string) => Buffer.from(s, "utf8").toString("hex");
  assert.equal(hex(MAJOR_NAMES.복지문화[1]), "eab888ec9cb5efbda5ebb3b5eca780efbda5ebacb8ed9994");
  assert.equal(hex(MAJOR_NAMES.교육[1]), "eab590ec9ca1efbda5eca781ec9785ed9b88eba0a8");
  assert.equal(hex(MAJOR_NAMES.참여권리[1]), "ecb0b8ec97acefbda5eab8b0ebb098");
  assert.equal(hex(MINOR_NAMES.온라인교육[1]), "ec98a8c2b7ec98a4ed9484eb9dbcec9db8eab590ec9ca1");
  assert.deepEqual(MINOR_NAMES.문화활동, ["문화활동", "문화활동 및 생활지원"]);
});

test("DB 요청: 지역은 포함, 분류는 예전·지금 이름 중 하나, 마감 구분 제외. 키워드로는 거르지 않는다(log/048)", () => {
  const url = new URL(buildQueryUrl({ url: "https://ref.supabase.co/" }, { zipCd: "11110", lclsfNm: "복지문화", mclsfNm: "문화활동", plcyKywdNm: "바우처" }));
  assert.equal(url.pathname, "/rest/v1/policies");
  const p = Object.fromEntries(url.searchParams);
  assert.deepEqual(p, {
    select: "*",
    closed: "is.false",
    limit: "1000",
    region_codes: 'cs.{"11110"}',
    majors: `ov.{"복지문화","금융･복지･문화"}`,
    minors: 'ov.{"문화활동","문화활동 및 생활지원"}',
  });
  const bare = Object.fromEntries(new URL(buildQueryUrl({ url: "https://ref.supabase.co" }, { zipCd: "11110", lclsfNm: "일자리" })).searchParams);
  assert.deepEqual(Object.keys(bare).sort(), ["closed", "limit", "majors", "region_codes", "select"]);
});

test("DB 응답 행을 Policy로 바꾸고, 같은 요청은 캐시에서 돌려준다. 실패는 상태만 알린다", async () => {
  const rows = policies.slice(0, 3).map((p) => toRow(p, AT));
  let calls = 0;
  let seen: Headers | undefined;
  const read = dbPolicies({ url: "https://ref.supabase.co", key: "sb_publishable_TEST" }, (async (_u: string, init: RequestInit) => {
    calls++;
    seen = new Headers(init.headers);
    return Response.json(rows);
  }) as typeof fetch);
  const q = { zipCd: "11545", lclsfNm: "주거" };
  const page = await read(q);
  assert.deepEqual(page.policies, policies.slice(0, 3));
  assert.equal(page.total, 3);
  await read(q);
  assert.equal(calls, 1);
  assert.equal(seen?.get("apikey"), "sb_publishable_TEST");
  assert.equal(seen?.get("authorization"), null);
  const broken = dbPolicies({ url: "https://ref.supabase.co", key: "k" }, (async () => new Response("rows 홍길동", { status: 500 })) as typeof fetch);
  await assert.rejects(broken({ zipCd: "11590", lclsfNm: "주거" }), (e: unknown) => e instanceof DbError && e.message === "정책 DB HTTP 500");
});

test("정책 출처: DB 설정이 있으면 DB, 없으면 온통청년 API, 둘 다 없으면 무엇을 채울지 알린다", () => {
  const db = policySourceFromEnv({ SUPABASE_URL: "https://ref.supabase.co", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x", YOUTHCENTER_API_KEY: "y" });
  assert.ok(!("error" in db) && db.kind === "db");
  const api = policySourceFromEnv({ SUPABASE_URL: "https://ref.supabase.co", YOUTHCENTER_API_KEY: "y" });
  assert.ok(!("error" in api) && api.kind === "api");
  assert.ok("error" in policySourceFromEnv({}));
});

test("중분류마다 속한 대분류가 있고, 그 대분류 목록에 든 값이다", () => {
  for (const m of MINOR) assert.ok(MINOR_MAJOR[m].length > 0 && MINOR_MAJOR[m].every((x) => (MAJOR as readonly string[]).includes(x)), m);
});

// 유사 검색(D25, T16)
test("유사 검색 요청: LLM이 뽑은 단어와 시군구 코드만 보내고, 응답은 Policy로 바꾸며 같은 요청은 캐시에서 돌려준다", async () => {
  const db = { url: "https://x.supabase.co/", key: "sb_publishable_test" };
  const req = buildSimilarRequest(db, { terms: ["월세", "임차"], zipCd: "11440" });
  assert.equal(req.url, "https://x.supabase.co/rest/v1/rpc/similar_policies");
  assert.deepEqual(JSON.parse(req.body), { terms: ["월세", "임차"], zip: "11440", max_rows: SIMILAR_ROWS });
  const calls: RequestInit[] = [];
  const fake: typeof fetch = async (_url, init) => {
    calls.push(init!);
    return new Response(JSON.stringify([toRow(policies[0], AT)]), { status: 200 });
  };
  const similar = dbSimilar(db, fake);
  const page = await similar({ terms: ["주거비"], zipCd: "11110" });
  assert.deepEqual(page.policies, [policies[0]]);
  await similar({ terms: ["주거비"], zipCd: "11110" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "POST");
  const failing = dbSimilar(db, async () => new Response("secret body", { status: 404 }));
  await assert.rejects(failing({ terms: ["없는단어"], zipCd: "11110" }), (e: Error) => e instanceof DbError && !e.message.includes("secret"));
});

test("유사 검색은 정책 DB이고 SIMILAR_SEARCH=on일 때만 켜진다", () => {
  const db = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test" };
  const on = policySourceFromEnv({ ...db, SIMILAR_SEARCH: "on" });
  const off = policySourceFromEnv(db);
  const api = policySourceFromEnv({ YOUTHCENTER_API_KEY: "k", SIMILAR_SEARCH: "on" });
  assert.ok("fetch" in on && on.similar);
  assert.ok("fetch" in off && !off.similar);
  assert.ok("fetch" in api && !api.similar);
});

test("유사 검색 마이그레이션: 정책 표를 바꾸지 않고, 읽기 함수 실행 권한만 공개 키에 준다", () => {
  const sql = readFileSync(join(import.meta.dirname, "../../supabase/migrations/20261206150000_policies_similar.sql"), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  assert.match(code, /security invoker/);
  assert.match(code, /set search_path = ''/);
  assert.match(code, /revoke execute on function public\.similar_policies\(text\[\], text, integer\) from public/);
  assert.doesNotMatch(code, /\b(insert|update|delete|truncate|alter table|drop)\b/i);
  assert.doesNotMatch(code, /grant\s+(?!execute)/i);
});
