// 화면 쪽 순수 로직: 선택지가 서버 검증을 통과하는지, 대화 저장, api/chat 호출 결과. 실제 API를 부르지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseChatRequest } from "../chat/validate.ts";
import { parseResponse } from "../sources/youthcenter.ts";
import { readSample } from "../test/fixtures.ts";
import { AGES, HOUSEHOLDS, HOUSINGS, INCOMES, JOBS, MARITAL, REGIONS, SCHOOLS } from "./options.ts";
import { stagesAt } from "./progress.ts";
import { sendChat } from "./send.ts";
import { EMPTY, KEY, load, parseSaved, save } from "./session.ts";
import type { Saved } from "./session.ts";

test("화면의 모든 선택지 값은 api/chat 요청 검증을 통과한다 (D10, D14)", () => {
  const first = { age: AGES[0], sggCode: REGIONS[0].items[0].value, job: JOBS[0].value };
  const all = [
    ...AGES.map((age) => ({ ...first, age })),
    ...REGIONS.flatMap((r) => r.items).map((o) => ({ ...first, sggCode: o.value })),
    ...JOBS.map((o) => ({ ...first, job: o.value })),
    ...SCHOOLS.map((o) => ({ ...first, school: o.value })),
    ...MARITAL.map((o) => ({ ...first, marital: o.value })),
    ...INCOMES.map((o) => ({ ...first, incomeBand: o.value })),
    ...HOUSINGS.map((o) => ({ ...first, housing: o.value })),
    ...HOUSEHOLDS.map((o) => ({ ...first, householdSize: Number(o.value) })),
  ];
  for (const profile of all) assert.doesNotThrow(() => parseChatRequest({ question: "질문", profile }), JSON.stringify(profile));
  assert.deepEqual([JOBS.length, SCHOOLS.length, MARITAL.length], [9, 9, 2]);
});

test("지역 선택지의 코드는 온통청년 응답에 실제로 나오는 시군구 코드다", () => {
  const seen = new Set(
    ["A_list.json", "B_list.json", "probe_zip_11110.json"].flatMap((f) => parseResponse(readSample(`youthcenter/${f}`)).policies.flatMap((p) => p.regionCodes)),
  );
  const codes = REGIONS.flatMap((r) => r.items.map((o) => o.value));
  assert.equal(codes.length, 25);
  for (const c of codes) assert.ok(seen.has(c), c);
});

const SAVED: Saved = {
  profile: { age: 26, sggCode: "11110", job: "0013003" },
  turns: [{ question: "지원금 있어요?", result: { ok: false, message: "잠시 후 다시" } }],
};

test("대화는 sessionStorage에 저장했다가 그대로 읽는다", () => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  save(storage, SAVED);
  assert.ok(store.has(KEY));
  assert.deepEqual(load(storage), SAVED);
});

test("저장값이 깨졌거나 저장소가 막혀 있으면 빈 대화로 시작하고 오류를 내지 않는다", () => {
  assert.deepEqual(parseSaved("{not json"), EMPTY);
  assert.deepEqual(parseSaved(JSON.stringify({ profile: { age: "26" }, turns: [{ question: 1 }] })), EMPTY);
  const blocked = {
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  };
  assert.deepEqual(load(blocked), EMPTY);
  assert.doesNotThrow(() => save(blocked, SAVED));
  assert.deepEqual(load(undefined), EMPTY);
});

const reply = (status: number, body: unknown): typeof fetch => async () => new Response(JSON.stringify(body), { status });
const REQ = { question: "지원금 있어요?", profile: { age: 26, sggCode: "11110", job: "0013003" } };

test("api/chat 성공 응답은 결과로, 서버 오류는 서버가 정한 문구로, 연결 실패는 연결 안내로 바뀐다", async () => {
  const ok = { query: { major: "일자리", minor: null, keyword: null, terms: [] }, matched: 0, cards: [], more: 0 };
  assert.deepEqual(await sendChat(REQ, reply(200, ok)), { ok: true, data: ok });
  assert.deepEqual(await sendChat(REQ, reply(503, { error: "지금 이용자가 많습니다" })), { ok: false, message: "지금 이용자가 많습니다" });
  const down: typeof fetch = async () => {
    throw new TypeError("fetch failed");
  };
  const failed = await sendChat(REQ, down);
  assert.ok(!failed.ok && /연결/.test(failed.message));
  const html: typeof fetch = async () => new Response("<html>", { status: 502 });
  assert.equal((await sendChat(REQ, html)).ok, false);
});

test("답이 너무 늦으면 기다리지 않고 시간 초과 안내를 보여 준다", async () => {
  // AbortSignal.timeout의 타이머는 프로세스를 붙잡지 않아서, 느린 서버 흉내가 타이머 하나를 쥐고 있는다
  const slow: typeof fetch = (_url, init) =>
    new Promise((_, reject) => {
      const hold = setTimeout(() => {}, 5_000);
      init?.signal?.addEventListener("abort", () => {
        clearTimeout(hold);
        reject(init.signal!.reason);
      });
    });
  const r = await sendChat(REQ, slow, 20);
  assert.ok(!r.ok && /오래 걸려/.test(r.message));
});

test("기다리는 동안 단계는 시간 순서대로 하나씩 넘어가고, 마지막 단계에서 멈춘다", () => {
  const nowLabel = (ms: number, kind: "ask" | "rejudge") => stagesAt(ms, kind).find((s) => s.state === "now")?.label;
  assert.equal(nowLabel(0, "ask"), "질문 이해하기");
  assert.deepEqual(stagesAt(0, "ask").map((s) => s.state), ["now", "next", "next"]);
  assert.equal(nowLabel(3_500, "ask"), "정책 찾기");
  assert.deepEqual(stagesAt(60_000, "ask").map((s) => s.state), ["done", "done", "now"]);
  assert.deepEqual(stagesAt(30_000, "rejudge").map((s) => s.state), ["now"]);
});
