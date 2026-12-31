// api/chat 오류 처리와 개인정보(T10). 실제 API를 부르지 않는다: fetch를 바꿔 끼우고 저장 샘플을 돌려준다.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readSample } from "../../../lib/test/fixtures.ts";
import { POST } from "./route.ts";

const QUESTION = "서울 사는 26살 홍길동인데 아직 취업 못 했어요. 지원금 있어요?";
const PROFILE = { age: 26, sggCode: "11110", job: "0013003", incomeBand: "2천만 원 미만" };
const SECRETS = ["YC_SECRET_KEY", "GROQ_SECRET_KEY"];
const SUBSIDY = readSample("youthcenter/probe_kywd_subsidy.json");

const llmJson = (json: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(json) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
/** Response 본문은 한 번만 읽을 수 있어서 부를 때마다 새로 만든다 */
const understood = () => llmJson({ major: "일자리", minor: null, keyword: "보조금", terms: ["지원금"] });
const allPossible = (body: string) => {
  const ids = [...new Set([...body.matchAll(/\\"id\\":\\"([^"\\]+)\\"/g)].map((m) => m[1]))];
  return llmJson({ results: ids.map((id) => ({ id, verdict: "가능", reason: "테스트", ask_user: null })) });
};

let logs: string[] = [];
const realFetch = globalThis.fetch;
const realError = console.error;

/** 온통청년은 youth(), LLM은 llm(호출 순번, 요청 본문)으로 답한다 */
const stub = (youth: () => Response | Promise<Response>, llm: (call: number, body: string) => Response) => {
  let calls = 0;
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const host = new URL(String(url)).host;
    if (host === "www.youthcenter.go.kr") return youth();
    if (host === "api.groq.com") return llm(++calls, String(init?.body));
    throw new Error(`예상 밖 호출: ${host}`);
  }) as typeof fetch;
};

/** 판정은 서버 메모리에 캐시된다(log/065). 판정 자체를 보는 테스트는 age를 바꿔 앞 테스트의 판정을 받지 않게 한다 */
const post = async (sggCode = PROFILE.sggCode, age = PROFILE.age) => {
  const res = await POST(new Request("http://test/api/chat", { method: "POST", body: JSON.stringify({ question: QUESTION, profile: { ...PROFILE, sggCode, age } }) }));
  return { status: res.status, body: (await res.json()) as { error?: string; cards?: { verdict: string; reason: string }[] } };
};

beforeEach(() => {
  logs = [];
  process.env.YOUTHCENTER_API_KEY = SECRETS[0];
  process.env.GROQ_API_KEY = SECRETS[1];
  delete process.env.LLM_PROVIDER;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_PUBLISHABLE_KEY;
  console.error = (...args: unknown[]) => void logs.push(args.map(String).join(" "));
});
afterEach(() => {
  globalThis.fetch = realFetch;
  console.error = realError;
});

/** 개인정보: 로그에는 실패 종류만. 질문·선택값·키·외부 응답 내용이 없다 */
const assertCleanLogs = () => {
  const all = logs.join("\n");
  for (const leak of [QUESTION, "홍길동", "26", PROFILE.incomeBand, ...SECRETS]) assert.ok(!all.includes(leak), `로그에 ${leak}`);
};

test("정상 응답은 로그를 남기지 않는다", async () => {
  stub(() => Response.json(SUBSIDY), (n, body) => (n === 1 ? understood() : allPossible(body)));
  const { status, body } = await post("11140");
  assert.equal(status, 200);
  assert.ok((body.cards ?? []).length > 0);
  assert.deepEqual(logs, []);
});

test("같은 조건으로 다시 물으면 판정은 서버 메모리 캐시에서 꺼내고 LLM은 이해 단계만 부른다 (log/065)", async () => {
  let llmCalls = 0;
  stub(() => Response.json(SUBSIDY), (n, body) => (++llmCalls, n === 1 ? understood() : allPossible(body)));
  const first = await post("11140", 33);
  const judged = llmCalls;
  assert.equal(judged, 2, "이해 1회 + Groq는 정책을 묶어 판정 1회(log/073)");
  stub(() => Response.json(SUBSIDY), (n, body) => (++llmCalls, n === 1 ? understood() : allPossible(body)));
  const second = await post("11140", 33);
  assert.equal(llmCalls - judged, 1);
  assert.deepEqual(second.body.cards, first.body.cards);
  assert.deepEqual(logs, []);
});

test("LLM이 질문을 되풀이한 JSON 아닌 답을 주면 502, 로그에는 종류만 남는다(JSON.parse 오류 문구에 입력이 섞인다)", async () => {
  stub(() => Response.json(SUBSIDY), () => Response.json({ choices: [{ message: { content: `${QUESTION} 그러니까 {` } }] }));
  const { status, body } = await post("11170");
  assert.equal(status, 502);
  assert.match(body.error ?? "", /AI 응답/);
  assert.deepEqual(logs, ["chat failed: LlmError (groq 응답이 JSON이 아니다)"]);
  assertCleanLogs();
});

test("질문에서 분야를 못 고르면 422와 다시 물어 달라는 안내", async () => {
  stub(() => Response.json(SUBSIDY), () => llmJson({ major: "날씨", terms: [] }));
  const { status, body } = await post("11200");
  assert.equal(status, 422);
  assert.match(body.error ?? "", /다시 물어봐/);
  assertCleanLogs();
});

test("온통청년 장애·시간 초과는 502와 온통청년 안내, 키가 든 URL은 어디에도 남지 않는다", async () => {
  for (const [sgg, youth] of [
    ["11215", () => new Response("<html>점검 중</html>", { status: 500 })],
    ["11230", () => Promise.reject(Object.assign(new Error("timeout"), { name: "TimeoutError" }))],
    ["11260", () => new Response("<html>not json</html>", { status: 200 })],
  ] as const) {
    stub(youth, understood);
    const { status, body } = await post(sgg);
    assert.equal(status, 502, sgg);
    assert.match(body.error ?? "", /온통청년/);
    assert.ok(!JSON.stringify(body).includes(SECRETS[0]));
  }
  assert.deepEqual(logs, ["chat failed: PublicApiError", "chat failed: PublicApiError", "chat failed: PublicApiError"]);
  assertCleanLogs();
});

test("이해 단계 한도 초과는 503", async () => {
  stub(() => Response.json(SUBSIDY), () => new Response("", { status: 429, headers: { "retry-after": "20" } }));
  const { status, body } = await post("11290");
  assert.equal(status, 503);
  assert.match(body.error ?? "", /이용자가 많습니다/);
  assertCleanLogs();
});

test("판정 단계만 실패하면 찾은 정책은 보여 주고, 잘못된 '가능' 없이 '확인 필요'(또는 서버 판정 '불가')로 둔다", async () => {
  for (const [sgg, judgeFails] of [
    ["11305", () => new Response("", { status: 429 })],
    ["11320", () => new Response("", { status: 500 })],
    ["11350", () => Response.json({ choices: [{ message: { content: "판정 못 함" } }] })],
  ] as const) {
    stub(() => Response.json(SUBSIDY), (n) => (n === 1 ? understood() : judgeFails()));
    const { status, body } = await post(sgg, 31);
    assert.equal(status, 200, sgg);
    const cards = body.cards ?? [];
    assert.ok(cards.length > 0);
    assert.ok(cards.every((c) => c.verdict !== "가능"), sgg);
    assert.ok(cards.some((c) => /자격 판정을 하지 못했어요/.test(c.reason)), sgg);
  }
  assert.deepEqual(logs, ["judge failed: RateLimitError", "judge failed: LlmError (groq HTTP 500)", "judge failed: LlmError (groq 응답이 JSON이 아니다)"]);
  assertCleanLogs();
});

test("키가 없으면 500 설정 안내, 요청이 이상하면 400", async () => {
  delete process.env.GROQ_API_KEY;
  assert.equal((await post()).status, 500);
  process.env.GROQ_API_KEY = SECRETS[1];
  const bad = await POST(new Request("http://test/api/chat", { method: "POST", body: "{not json" }));
  assert.equal(bad.status, 400);
});

test("정책 DB 설정이 있으면 온통청년 대신 DB를 읽고, DB가 실패하면 502와 안내", async () => {
  const { parseResponse } = await import("../../../lib/sources/youthcenter.ts");
  const { toRow } = await import("../../../lib/db/policies.ts");
  const rows = parseResponse(SUBSIDY).policies.map((p) => toRow(p, "2026-12-04T00:00:00.000Z"));
  process.env.SUPABASE_URL = "https://ref.supabase.co";
  process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_TEST";
  let calls = 0;
  const hosts: string[] = [];
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const host = new URL(String(url)).host;
    hosts.push(host);
    if (host === "ref.supabase.co") return Response.json(rows);
    if (host === "api.groq.com") return ++calls === 1 ? understood() : allPossible(String(init?.body));
    throw new Error(`예상 밖 호출: ${host}`);
  }) as typeof fetch;
  const ok = await post("11380");
  assert.equal(ok.status, 200);
  assert.ok((ok.body.cards ?? []).length > 0);
  assert.ok(!hosts.includes("www.youthcenter.go.kr"));
  globalThis.fetch = (async (url: string | URL) => (new URL(String(url)).host === "ref.supabase.co" ? new Response("", { status: 503 }) : understood())) as typeof fetch;
  const down = await post("11410");
  assert.equal(down.status, 502);
  assert.match(down.body.error ?? "", /정책 정보/);
  assertCleanLogs();
});

test("민감 정보(이름·연봉·상세 주소·전화번호)는 질문 이해 호출 밖으로 나가지 않는다: 공공 API·판정 호출·로그·응답 어디에도 없다", async () => {
  const leaks = ["홍길동", "3,200", "3200", "망원동", "123-4", "010-1234-5678"];
  const question = "저는 홍길동이고 연봉 3,200만원 받는 25살이에요. 망원동 123-4에 살아요(010-1234-5678). 월세 지원 있나요?";
  const sent: string[] = [];
  const llmBodies: string[] = [];
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    if (u.host === "www.youthcenter.go.kr") return (sent.push(decodeURIComponent(u.search)), Response.json(SUBSIDY));
    if (u.host === "api.groq.com") {
      llmBodies.push(String(init?.body));
      // 이해 단계는 사용자가 말한 대로 민감 정보 종류를 표시하고, 숫자 든 단어를 섞어 보낸다(코드가 걸러야 한다)
      return llmBodies.length === 1
        ? llmJson({ major: "주거", terms: ["월세", "연봉3200만원", "123-4"], age: 25, sensitive: ["이름", "소득 금액", "주소"] })
        : allPossible(String(init?.body));
    }
    throw new Error(`예상 밖 호출: ${u.host}`);
  }) as typeof fetch;
  const res = await POST(new Request("http://test/api/chat", { method: "POST", body: JSON.stringify({ question, profile: { age: 25 } }) }));
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual(body.sensitive, ["소득 금액", "이름", "주소"]);
  assert.ok(llmBodies.length > 1, "판정 호출이 있어야 판정 쪽 누출을 볼 수 있다");
  assert.ok(llmBodies[0].includes("홍길동"), "질문 문장은 이해 호출에만 간다(알려진 한계)");
  const outside = { 공공API: sent.join("\n"), 판정호출: llmBodies.slice(1).join("\n"), 로그: logs.join("\n"), 응답: JSON.stringify(body) };
  for (const [where, text] of Object.entries(outside)) for (const leak of leaks) assert.ok(!text.includes(leak), `${where}에 ${leak}`);
});
