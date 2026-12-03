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
