// 화면 쪽 순수 로직: 선택지가 서버 검증을 통과하는지, 대화 저장, api/chat 호출 결과, 다시 판정 요청. 실제 API를 부르지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseChatRequest } from "../chat/validate.ts";
import { parseResponse } from "../sources/youthcenter.ts";
import { readSample } from "../test/fixtures.ts";
import { AGES, HOUSEHOLDS, HOUSINGS, INCOMES, JOBS, MARITAL, REGIONS, SCHOOLS } from "./options.ts";
import type { Card, ChatResponse } from "../chat/types.ts";
import { stagesAt } from "./progress.ts";
import { redact } from "./redact.ts";
import { followUpRequest, sendChat } from "./send.ts";
import { addTurn, EMPTY, KEY, load, parseSaved, save } from "./session.ts";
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
  previous: { major: "일자리", minor: null, keyword: "보조금" },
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
  // D24 전 형식(응답에 conditions 없음)의 성공 턴은 화면이 그리지 못해 버린다. 조건은 형식이 맞으면 남긴다
  const old = { profile: { age: 26, sggCode: "11110", job: "0013003" }, turns: [{ question: "q", result: { ok: true, data: { cards: [] } } }] };
  assert.deepEqual(parseSaved(JSON.stringify(old)), { profile: old.profile, previous: null, turns: [] });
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

const card = (id: string, verdict: Card["verdict"], askUser: string | null = null): Card => ({
  id, name: id, operator: "", support: "", recommend: verdict === "가능", verdict, reason: "", askUser, applyEnd: null, url: "", needs: [],
});
const DATA: ChatResponse = {
  status: "ok",
  query: { major: "일자리", minor: null, keyword: "보조금", terms: ["지원금"] },
  profile: { age: 27, sggCode: "11620" },
  conditions: ["27세", "서울 관악구"],
  askMore: [],
  sensitive: [],
  regionScope: "local",
  matched: 3,
  cards: [card("R1", "가능"), card("R2", "확인 필요", "여성인가요?"), card("R3", "확인 필요", "농업인인가요?"), card("R4", "불가")],
  more: 0,
  others: [],
};

test("D24 한 턴이 성공하면 서버가 돌려준 조건·분류로 바꾸고, 실패하면 앞 조건을 그대로 둔다", () => {
  const ok = addTurn(EMPTY, { question: "q", result: { ok: true, data: DATA } });
  assert.deepEqual(ok.profile, DATA.profile);
  assert.deepEqual(ok.previous, { major: "일자리", minor: null, keyword: "보조금" });
  const failed = addTurn(ok, { question: "q2", result: { ok: false, message: "x" } });
  assert.deepEqual([failed.profile, failed.previous, failed.turns.length], [ok.profile, ok.previous, 2]);
});

test("D24 다시 판정 요청: '추가 확인 필요' 카드만 보내고, 고른 답만 넣고, 서버 검증을 통과한다", () => {
  const req = followUpRequest("q", DATA, DATA.profile, { R2: "예", R1: "아니오" }, "  혼자 살아요 ");
  assert.ok(req);
  assert.deepEqual(req.followUp, {
    query: { major: "일자리", minor: null, keyword: "보조금" },
    policyIds: ["R2", "R3"],
    answers: [{ policyId: "R2", question: "여성인가요?", answer: "예" }],
    extra: "혼자 살아요",
  });
  assert.doesNotThrow(() => parseChatRequest(req));
  assert.equal(followUpRequest("q", DATA, DATA.profile, {}, " "), null, "답도 추가 정보도 없으면 보내지 않는다");
  assert.equal(followUpRequest("q", { ...DATA, cards: [card("R1", "가능")] }, {}, {}, "정보"), null, "다시 판정할 카드가 없으면 보내지 않는다");
});

test("기다리는 동안 단계는 시간 순서대로 하나씩 넘어가고, 마지막 단계에서 멈춘다", () => {
  const states = (ms: number) => stagesAt(ms).map((s) => s.state);
  assert.deepEqual(states(0), ["now", "next", "next"]);
  assert.equal(stagesAt(3_500).find((s) => s.state === "now")?.label, "정책 찾기");
  assert.deepEqual(states(60_000), ["done", "done", "now"]);
});

test("보내기 전 가리기(log/070): 주민번호·전화·이메일·금액·상세 주소는 가리고, 나이·지역·가구원 수는 둔다", () => {
  const cases: [string, string, string[]][] = [
    ["연봉 2,800만원 받는 26살", "연봉 [소득 금액] 받는 26살", ["소득 금액"]],
    ["월급 180만원, 1억 2천만원, 3천만 원, 2500000원", "월급 [소득 금액], [소득 금액], [소득 금액], [소득 금액]", ["소득 금액"]],
    ["주민번호 980101-1234567, 연락처 010-1234-5678", "주민번호 [주민등록번호], 연락처 [전화번호]", ["주민등록번호", "전화번호"]],
    ["메일 a.b@x.co.kr", "메일 [이메일]", ["이메일"]],
    ["서울 마포구 망원동 123-4에 살아요", "서울 마포구 [상세 주소]에 살아요", ["상세 주소"]],
    ["월드컵로 25, 101동 1203호", "[상세 주소], [상세 주소]", ["상세 주소"]],
  ];
  for (const [q, text, removed] of cases) assert.deepEqual(redact(q), { text, removed }, q);
  const keep = "부산 사는 29살, 망원동에 살아요. 3인 가구, 2026년, 34세, 만 26세";
  assert.deepEqual(redact(keep), { text: keep, removed: [] });
});

test("가린 종류는 저장된 대화에 남고(값은 없음), 다시 읽어도 유지된다", () => {
  const { text, removed } = redact("연락처 010-1234-5678, 27살 취준생");
  const saved = addTurn(EMPTY, { question: text, removed, result: { ok: false, message: "x" } });
  const raw = JSON.stringify(saved);
  assert.ok(!raw.includes("010-1234-5678"));
  assert.deepEqual(parseSaved(raw).turns[0].removed, ["전화번호"]);
});
