// 질문 한 턴을 가짜 Groq와 저장 샘플로 돌린다. API·Groq를 부르지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { answer, describeConditions, JUDGE_INPUT_BUDGET, mergeProfile, reJudge, toPolicyProfile } from "./answer.ts";
import type { Deps } from "./answer.ts";
import { BadRequest, parseChatRequest } from "./validate.ts";
import type { ChatRequest } from "./types.ts";
import { DbError } from "../db/read.ts";
import { LlmError, RateLimitError } from "../llm/client.ts";
import type { ChatJson, Message } from "../llm/client.ts";
import { estimateTokens, judgeMessages, parseJudgements } from "../llm/judge.ts";
import type { Judgement } from "../llm/judge.ts";
import { parseUnderstanding } from "../llm/understand.ts";
import { codeCheck } from "../policy/codeVerdict.ts";
import { medianIncomeTable } from "../policy/medianIncome.ts";
import { isNationwide } from "../policy/regions.ts";
import { createTtlCache } from "../sources/cache.ts";
import { parseResponse } from "../sources/youthcenter.ts";
import type { PolicyQuery } from "../sources/youthcenter.ts";
import { readSample, SAMPLE_DAY } from "../test/fixtures.ts";

const QUESTION_A = "서울 사는 26살인데 아직 취업 못 했어요. 받을 수 있는 지원금 있어요?";
const REQ_A: ChatRequest = {
  question: QUESTION_A,
  profile: { age: 26, sggCode: "11110", job: "0013003", school: "0049007", marital: "0055002", householdSize: 1, incomeBand: "2천만 원 미만" },
};
const subsidyPage = parseResponse(readSample("youthcenter/probe_kywd_subsidy.json"));
const emptyPage = { total: 0, policies: [] };

/** 첫 호출은 이해 단계, 두 번째는 판정 단계로 보고 정해 둔 답을 돌려준다. */
const fakeChat = (understanding: unknown, verdict: string = "가능") => {
  const calls: Message[][] = [];
  const chat: ChatJson = async (messages) => {
    calls.push(messages);
    if (calls.length === 1) return { json: understanding, usage: null };
    const ids = [...messages[1].content.matchAll(/"id":"([^"]+)"/g)].map((m) => m[1]);
    return { json: { results: ids.map((id) => ({ id, verdict, reason: "테스트", ask_user: null })) }, usage: null };
  };
  return { chat, calls };
};

const deps = (chat: ChatJson, pages: (q: PolicyQuery) => typeof subsidyPage, queries: PolicyQuery[] = []): Deps => ({
  chat,
  fetchPolicies: async (q) => {
    queries.push(q);
    return pages(q);
  },
  today: SAMPLE_DAY,
});

test("질문 A 한 턴: 키워드로 좁혀 11건이 남고, 상위 5건 카드와 나머지 6건을 돌려준다 (M1, log/050)", async () => {
  const { chat, calls } = fakeChat({ major: "일자리", minor: null, keyword: "보조금", terms: ["지원금", "보조금", "수당"] });
  const res = await answer(REQ_A, deps(chat, () => subsidyPage));
  // 이해 1회 + 판정은 정책마다 1회씩 동시에(log/065). 판정 요청마다 정책은 하나다
  assert.equal(calls.length, 1 + res.cards.length);
  for (const m of calls.slice(1)) assert.equal(new Set([...m[1].content.matchAll(/"id":"([^"]+)"/g)].map((x) => x[1])).size, 1);
  assert.equal(res.matched, 11);
  assert.equal(res.cards.length, 5);
  assert.equal(res.more, 6);
  // 나머지 목록(log/061): 카드와 겹치지 않고, 코드로 확실히 안 맞는 정책은 빠지며, 라벨이 붙는다
  const cardIds = new Set(res.cards.map((c) => c.id));
  const byId = new Map(subsidyPage.policies.map((p) => [p.id, p]));
  assert.ok(res.others.length > 0 && res.others.length <= res.more);
  for (const o of res.others) {
    assert.ok(!cardIds.has(o.id), o.name);
    assert.notEqual(codeCheck(byId.get(o.id)!, toPolicyProfile(res.profile))?.verdict, "불가", o.name);
    assert.ok(Array.isArray(o.needs));
  }
  for (const c of res.cards) assert.ok(c.verdict !== "확인 필요" || c.needs.length > 0, `확인 필요 카드에는 라벨이 있다: ${c.name}`);
  assert.deepEqual(res.query, { major: "일자리", minor: null, keyword: "보조금", terms: ["지원금", "보조금", "수당"] });
});

test("서버 코드 판정이 LLM의 '가능'보다 앞선다: 군인 대상 정책은 '확인 필요'로 내려간다 (D10)", async () => {
  // 순위와 상관없이 판정 규칙을 보려고 질문 단어로 군인 대상 정책을 맨 앞에 올린다
  const { chat } = fakeChat({ major: "일자리", keyword: "보조금", terms: ["군장병", "전자책"] }, "가능");
  const res = await answer(REQ_A, deps(chat, () => subsidyPage));
  const soldier = res.cards.find((c) => c.name === "군장병 전자책 구독·구매 지원");
  assert.equal(soldier?.verdict, "확인 필요");
});

test("개인정보: 공공 API 요청에는 시군구 코드와 코드정의서 분류 값만 들어가고, 질문 문장과 목록 밖 값은 들어가지 않는다", async () => {
  const queries: PolicyQuery[] = [];
  const { chat } = fakeChat({ major: "일자리", minor: "서울 26살 미취업", keyword: QUESTION_A, terms: ["지원금"] });
  await answer(REQ_A, deps(chat, () => subsidyPage, queries));
  assert.deepEqual(queries, [{ zipCd: "11110", lclsfNm: "일자리", mclsfNm: undefined, plcyKywdNm: undefined }]);
  for (const q of queries) for (const v of Object.values(q)) assert.ok(!v || !QUESTION_A.includes(v), `질문 문장이 새었다: ${v}`);
});

test("키워드로 좁혀 0건이면 대분류만으로 한 번 더 부른다(최대 2회)", async () => {
  const queries: PolicyQuery[] = [];
  const { chat } = fakeChat({ major: "일자리", keyword: "인턴", terms: [] });
  const res = await answer(REQ_A, deps(chat, (q) => (q.plcyKywdNm ? emptyPage : subsidyPage), queries));
  assert.equal(queries.length, 2);
  assert.equal(queries[1].plcyKywdNm, undefined);
  assert.equal(res.matched, 11);
});

test("남는 정책이 없으면 판정 단계를 부르지 않는다", async () => {
  const { chat, calls } = fakeChat({ major: "일자리", terms: [] });
  const res = await answer(REQ_A, deps(chat, () => emptyPage));
  assert.equal(calls.length, 1);
  assert.deepEqual(res.cards, []);
});

test("판정 프롬프트가 토큰 예산을 넘으면 카드 수를 줄인다", async () => {
  const long = { ...subsidyPage, policies: subsidyPage.policies.map((p) => ({ ...p, support: p.support + "가".repeat(3000) })) };
  const { chat, calls } = fakeChat({ major: "일자리", keyword: "보조금", terms: [] });
  const res = await answer(REQ_A, deps(chat, () => long));
  assert.ok(res.cards.length < 8 && res.cards.length >= 1);
  assert.ok(estimateTokens(calls[1]) <= JUDGE_INPUT_BUDGET || res.cards.length === 1);
});

test("서버가 판정을 바꾸면 이유와 확인 질문도 서버가 쓴다: 특화 요건은 대상 목록을 묻는다 (log/029)", async () => {
  const { chat } = fakeChat({ major: "일자리", keyword: "보조금", terms: ["지원금"] }, "가능");
  const res = await answer(REQ_A, deps(chat, () => subsidyPage));
  const care = res.cards.find((c) => c.name === "사회복지시설 돌봄보조 인력 지원");
  assert.equal(care?.verdict, "확인 필요");
  assert.match(care?.reason ?? "", /대상 요건/);
  assert.match(care?.askUser ?? "", /여성/);
  const ok = res.cards.find((c) => c.name === "2026 취업날개 서비스 지원");
  assert.deepEqual([ok?.verdict, ok?.reason, ok?.askUser], ["가능", "테스트", null]);
});

test("이해 단계는 추론 강도를 낮춰(low) 부르고, 판정 단계는 기본값으로 부른다", async () => {
  const efforts: unknown[] = [];
  const base = fakeChat({ major: "일자리", keyword: "보조금", terms: [] }).chat;
  const chat: ChatJson = (messages, options) => {
    efforts.push(options?.reasoningEffort);
    return base(messages, options);
  };
  await answer(REQ_A, deps(chat, () => subsidyPage));
  assert.deepEqual(efforts, ["low", ...Array(efforts.length - 1).fill(undefined)]);
  assert.ok(efforts.length > 1);
});

test("판정 프롬프트는 단체·고용주 요건과 신청자 요건을 구분하라고 한다 (log/029)", () => {
  assert.match(judgeMessages(REQ_A.profile, [])[0].content, /청년이 갖출 요건으로만 판정/);
});

test("판정 결과가 빠지거나 이상하면 '확인 필요'로 둔다", () => {
  const m = parseJudgements({ results: [{ id: "a", verdict: "아마도" }, { id: "x", verdict: "가능" }, { id: "b", verdict: "가능", ask_user: "?" }] }, ["a", "b", "c"]);
  assert.equal(m.get("a")?.verdict, "확인 필요");
  assert.equal(m.get("b")?.askUser, null);
  assert.equal(m.get("c")?.verdict, "확인 필요");
  assert.equal(m.has("x"), false);
});

test("이해 단계: 대분류가 목록 밖이면 실패하고, 중분류·키워드는 목록 밖이면 버린다", () => {
  assert.throws(() => parseUnderstanding({ major: "취업" }));
  assert.deepEqual(parseUnderstanding({ major: "주거", minor: "월세", keyword: "주거지원", terms: ["월세", 3] }), {
    major: "주거",
    minor: null,
    keyword: "주거지원",
    terms: ["월세"],
    profile: {},
    sensitive: [],
  });
});

test("판정 프롬프트에 중위소득 표와 소득 구간이 들어가고, 시군구 코드는 들어가지 않는다", () => {
  const text = judgeMessages(REQ_A.profile, subsidyPage.policies.slice(0, 1))[1].content;
  assert.match(text, /1인 가구: 월 256만 원/);
  assert.match(text, /2천만 원 미만/);
  assert.ok(!text.includes("11110"));
  assert.match(medianIncomeTable(), /4인 가구: 월 649만 원/);
});

test("요청 검증: 형식이 틀리면 400으로 돌려보낼 오류를 낸다", () => {
  const ok = parseChatRequest({ question: " 질문 ", profile: { age: 26, sggCode: "11110", job: "0013003" } });
  assert.equal(ok.question, "질문");
  for (const bad of [
    { question: "", profile: { age: 26, sggCode: "11110", job: "0013003" } },
    { question: "q", profile: { age: 26, sggCode: "123", job: "0013003" } },
    { question: "q", profile: { age: 26.5, sggCode: "11110", job: "0013003" } },
    { question: "q", profile: { age: 26, sggCode: "11110", job: "9999999" } },
    { question: "q", profile: { age: 26, sggCode: "11110", job: "0013003", incomeBand: "1억" } },
  ]) {
    assert.throws(() => parseChatRequest(bad), BadRequest);
  }
});

test("trace는 필터 통과 정책 전체와 판정에 넘긴 정책을 알려 주고, 응답 형식은 정해진 필드만 가진다(평가 세트용, others는 log/061)", async () => {
  const { chat } = fakeChat({ major: "일자리", minor: null, keyword: "보조금", terms: ["지원금"] });
  let seen: { matched: { id: string }[]; picked: { id: string }[] } | null = null;
  const res = await answer(REQ_A, { ...deps(chat, () => subsidyPage), trace: (t) => (seen = t) });
  assert.ok(seen);
  const t = seen as { matched: { id: string }[]; picked: { id: string }[] };
  assert.equal(t.matched.length, res.matched);
  assert.deepEqual(t.picked.map((p) => p.id), res.cards.map((c) => c.id));
  assert.deepEqual(Object.keys(res).sort(), ["askMore", "cards", "conditions", "matched", "more", "others", "profile", "query", "regionScope", "sensitive", "status"]);
});

// 이어지는 대화(D21): 확인 질문에 답하면 그 정책만 다시 판정한다
const CARE = subsidyPage.policies.find((p) => p.name === "사회복지시설 돌봄보조 인력 지원")!;
const SKILL = subsidyPage.policies.find((p) => p.name.includes("국가기술자격 응시료"))!;
const SUBSIDY_QUERY = { major: "일자리", minor: null, keyword: "보조금" };

/** 판정 단계만 부른다. 받은 메시지를 남기고 정해 둔 판정을 돌려준다 */
const judgeOnly = (verdict: string) => {
  const calls: Message[][] = [];
  const chat: ChatJson = async (messages) => {
    calls.push(messages);
    const ids = [...messages[1].content.matchAll(/"id":"([^"]+)"/g)].map((m) => m[1]);
    return { json: { results: [...new Set(ids)].map((id) => ({ id, verdict, reason: "답을 반영했다", ask_user: null })) }, usage: null };
  };
  return { chat, calls };
};

test("서버가 낸 특화 요건 질문에 '예'라고 답하면 요건을 충족한 것으로 보고, 이해 단계 없이 그 정책만 다시 판정한다 (D21)", async () => {
  const first = await answer(REQ_A, deps(fakeChat({ major: "일자리", keyword: "보조금", terms: ["지원금"] }, "가능").chat, () => subsidyPage));
  const care = first.cards.find((c) => c.id === CARE.id)!;
  assert.equal(care.verdict, "확인 필요");
  const { chat, calls } = judgeOnly("가능");
  const res = await reJudge(
    { ...REQ_A, followUp: { query: SUBSIDY_QUERY, policyIds: [CARE.id], answers: [{ policyId: CARE.id, question: care.askUser!, answer: "예" }] } },
    deps(chat, () => subsidyPage),
  );
  assert.equal(calls.length, 1);
  assert.deepEqual(res.cards.map((c) => [c.id, c.verdict]), [[CARE.id, "가능"]]);
  assert.equal(res.more, 0);
});

test("서버 질문에 '아니오'면 LLM을 부르지 않고 '불가', '모름'이면 '확인 필요'로 남는다", async () => {
  const care = (await answer(REQ_A, deps(fakeChat({ major: "일자리", keyword: "보조금", terms: [] }).chat, () => subsidyPage))).cards.find((c) => c.id === CARE.id)!;
  const no = judgeOnly("가능");
  const resNo = await reJudge({ ...REQ_A, followUp: { query: SUBSIDY_QUERY, policyIds: [CARE.id], answers: [{ policyId: CARE.id, question: care.askUser!, answer: "아니오" }] } }, deps(no.chat, () => subsidyPage));
  assert.equal(no.calls.length, 0);
  assert.equal(resNo.cards[0].verdict, "불가");
  assert.match(resNo.cards[0].reason, /아니오/);
  const unsure = judgeOnly("가능");
  const resUnsure = await reJudge({ ...REQ_A, followUp: { query: SUBSIDY_QUERY, policyIds: [CARE.id], answers: [{ policyId: CARE.id, question: care.askUser!, answer: "모름" }] } }, deps(unsure.chat, () => subsidyPage));
  assert.equal(resUnsure.cards[0].verdict, "확인 필요");
});

test("LLM이 낸 확인 질문의 답은 판정 프롬프트에 정책 번호와 함께 들어간다", async () => {
  const { chat, calls } = judgeOnly("가능");
  const question = "국가기술자격 시험에 응시할 예정인가요?";
  await reJudge({ ...REQ_A, followUp: { query: SUBSIDY_QUERY, policyIds: [SKILL.id], answers: [{ policyId: SKILL.id, question, answer: "예" }] } }, deps(chat, () => subsidyPage));
  const prompt = calls[0][1].content;
  assert.ok(prompt.includes("사용자가 답한 확인 질문"));
  assert.ok(prompt.includes(`${question} → 예`));
  assert.ok(prompt.includes(SKILL.id));
});

test("다시 판정할 정책이 검색에서 사라졌으면 그 카드는 빼고, 좁힌 요청에 없으면 넓힌 요청에서 찾는다", async () => {
  const queries: PolicyQuery[] = [];
  const { chat } = judgeOnly("가능");
  const res = await reJudge(
    { ...REQ_A, followUp: { query: SUBSIDY_QUERY, policyIds: [SKILL.id, "R9999999999999"], answers: [{ policyId: SKILL.id, question: "질문", answer: "예" }, { policyId: "R9999999999999", question: "질문", answer: "예" }] } },
    deps(chat, (q) => (q.plcyKywdNm ? emptyPage : subsidyPage), queries),
  );
  assert.deepEqual(res.cards.map((c) => c.id), [SKILL.id]);
  assert.deepEqual(queries.map((q) => q.plcyKywdNm ?? null), ["보조금", null]);
});

test("followUp 검증: 검색 요청값은 코드정의서 목록 안, 답은 선택지만 받는다", () => {
  const ok = { query: SUBSIDY_QUERY, policyIds: ["R2026"], answers: [{ policyId: "R2026", question: "해당하나요?", answer: "예" }] };
  assert.deepEqual(parseChatRequest({ ...REQ_A, followUp: ok }).followUp, ok);
  const bad = [
    { ...ok, query: { ...ok.query, major: "아무거나" } },
    { ...ok, query: { ...ok.query, keyword: "서울 사는 26살" } },
    { ...ok, answers: [{ ...ok.answers[0], answer: "연봉 3천" }] },
    { ...ok, answers: [] },
    { ...ok, answers: [{ ...ok.answers[0], policyId: "../x" }] },
    { ...ok, policyIds: [] },
    { ...ok, answers: [{ ...ok.answers[0], policyId: "R9999" }] },
    { ...ok, answers: [], extra: "가".repeat(301) },
  ];
  for (const followUp of bad) assert.throws(() => parseChatRequest({ ...REQ_A, followUp }), BadRequest, JSON.stringify(followUp));
  assert.equal(parseChatRequest(REQ_A).followUp, undefined);
});

test("좁힌 요청이 5건보다 적으면 대분류로 넓혀 합치고, 좁힌 결과는 잃지 않는다(log/041 창업 질문)", async () => {
  const queries: PolicyQuery[] = [];
  const few = { total: 2, policies: subsidyPage.policies.filter((p) => p.name.includes("취업날개") || p.name.includes("응시료")) };
  const { chat } = fakeChat({ major: "일자리", minor: null, keyword: "보조금", terms: ["지원금"] });
  const res = await answer(REQ_A, deps(chat, (q) => (q.plcyKywdNm ? few : subsidyPage), queries));
  assert.deepEqual(queries.map((q) => q.plcyKywdNm ?? null), ["보조금", null]);
  assert.ok(res.matched > few.policies.length);
  for (const p of few.policies) assert.ok(res.cards.some((c) => c.id === p.id) || res.more > 0, p.name);
  assert.equal(new Set(res.cards.map((c) => c.id)).size, res.cards.length);
});

test("대분류와 중분류가 맞지 않으면 중분류 쪽 대분류를 쓴다(평가 E01: 복지문화 + 취업 → 일자리)", () => {
  assert.equal(parseUnderstanding({ major: "복지문화", minor: "취업", terms: [] }).major, "일자리");
  assert.equal(parseUnderstanding({ major: "참여권리", minor: "권익보호", terms: [] }).major, "참여권리");
  assert.equal(parseUnderstanding({ major: "일자리", minor: "권익보호", terms: [] }).major, "일자리");
  assert.equal(parseUnderstanding({ major: "엉뚱함", minor: "기숙사", terms: [] }).major, "주거");
  assert.equal(parseUnderstanding({ major: "주거", minor: null, terms: [] }).major, "주거");
});

test("판정 프롬프트(log/051): 오늘 날짜를 주고, 내부 사업·끝난 기간은 '불가', 한정된 대상은 말하지 않았으면 '확인 필요' 규칙이 들어 있다", async () => {
  const [system, user] = judgeMessages(REQ_A.profile, subsidyPage.policies.slice(0, 1), undefined, new Date(2026, 11, 4));
  assert.match(user.content, /^오늘: 2026-12-04/);
  assert.match(system.content, /정부·기관 내부 사업/);
  assert.match(system.content, /이미 끝났을 때/);
  assert.match(system.content, /사용자가 그렇다고 말하지 않았으면 "확인 필요"/);
  const { chat, calls } = fakeChat({ major: "일자리", keyword: "보조금", terms: ["지원금"] });
  await answer(REQ_A, deps(chat, () => subsidyPage));
  assert.match(calls[1][1].content, /^오늘: 2026-11-08/);
});

// D24 대화형 추천: 조건은 질문에서 뽑고, 정보가 없으면 그 조건으로 막지 않고, 추천·비추천으로 답한다
test("D24 조건 뽑기: 목록 밖 값은 버리고, 서울 구는 코드로, 민감 정보는 종류만 받고, 숫자 든 단어는 순위 단어에서 뺀다", () => {
  const u = parseUnderstanding({
    major: "주거",
    terms: ["월세", "연봉3000만원", "망원동123"],
    age: 26,
    region: "마포구",
    job: "미취업자",
    school: "박사",
    special: ["기타", "장애인", "외계인"],
    housing: "전세",
    household: 1,
    sensitive: ["소득 금액", "주민번호", "전화번호"],
  });
  assert.deepEqual(u.terms, ["월세"]);
  assert.deepEqual(u.profile, { age: 26, sggCode: "11440", job: "0013003", special: ["0014005"], householdSize: 1 });
  assert.deepEqual(u.sensitive, ["소득 금액", "전화번호"]);
  assert.deepEqual(parseUnderstanding({ major: "주거", age: 70, region: "부산 해운대구", household: 0 }).profile, {});
  assert.deepEqual(parseUnderstanding({ major: "주거", region: "부산" }).profile, { sggCode: "26" }, "구를 몰라도 시·도는 받는다(log/067)");
});

test("D24 앞 턴 분류: 조건만 말한 질문은 앞 턴 분류로 다시 찾고, 앞 턴도 없으면 실패한다", () => {
  const prev = { major: "일자리", minor: null, keyword: "보조금" };
  const u = parseUnderstanding({ major: null, age: 27 }, prev);
  assert.deepEqual([u.major, u.keyword, u.profile.age], ["일자리", "보조금", 27]);
  assert.throws(() => parseUnderstanding({ major: null, age: 27 }));
  assert.equal(parseChatRequest({ ...REQ_A, previous: prev }).previous?.keyword, "보조금");
  assert.throws(() => parseChatRequest({ ...REQ_A, previous: { major: "아무거나" } }), BadRequest);
});

test("D24 정보가 없으면: 빈 조건으로도 답하고, 지역을 모르면 종로구 코드로 찾아 전국 정책만 남기며, 판정 '가능'은 추천이다", async () => {
  const queries: PolicyQuery[] = [];
  const { chat, calls } = fakeChat({ major: "일자리", keyword: "보조금", terms: ["지원금"] }, "가능");
  const res = await answer({ question: "지원금 있어요?", profile: {} }, deps(chat, () => subsidyPage, queries));
  assert.equal(queries[0].zipCd, "11110");
  assert.equal(res.regionScope, "nationwide");
  assert.ok(res.cards.length > 0);
  const ids = new Set(res.cards.map((c) => c.id));
  for (const p of subsidyPage.policies.filter((p) => ids.has(p.id))) assert.ok(isNationwide(p), p.name);
  assert.ok(res.cards.some((c) => c.recommend && c.verdict === "가능"));
  for (const c of res.cards) assert.equal(c.recommend, c.verdict === "가능");
  assert.deepEqual(res.conditions, []);
  assert.ok(res.askMore.includes("나이") && res.askMore.includes("사는 곳"));
  assert.ok(!res.askMore.some((a) => a.includes("소득")), "소득 금액은 묻지 않는다");
  assert.match(calls[1][1].content, /알려 준 정보 없음/);
});

test("D24 질문에서 뽑은 조건은 앞 턴 조건과 합쳐 응답에 돌려주고, '○○ 조건' 문구는 코드 값에서 만든다", async () => {
  const { chat } = fakeChat({ major: "일자리", keyword: "보조금", terms: [], age: 27, region: "관악구" });
  const res = await answer({ question: "27살이고 관악구 살아요", profile: { job: "0013003", age: 26 } }, deps(chat, () => subsidyPage));
  assert.deepEqual(res.profile, { job: "0013003", age: 27, sggCode: "11620" });
  assert.deepEqual(res.conditions, ["27세", "서울 관악구", "미취업자"]);
  assert.equal(res.regionScope, "local");
  assert.deepEqual(mergeProfile({ special: ["0014001"] }, { special: ["0014006"] }).special, ["0014001", "0014006"]);
  assert.deepEqual(describeConditions({ incomeBand: "모름", housing: "무주택", householdSize: 6 }), ["무주택", "6명 이상 가구"]);
});

test("D24 민감 정보: 금액·주소는 공공 API 요청과 순위 단어에 들어가지 않고 종류만 알린다", async () => {
  const queries: PolicyQuery[] = [];
  const { chat } = fakeChat({ major: "주거", terms: ["월세", "연봉3200만원"], sensitive: ["소득 금액", "주소"] });
  const res = await answer({ question: "연봉 3200만원이고 망원로 12 살아요. 월세 지원 있나요?", profile: {} }, deps(chat, () => emptyPage, queries));
  assert.deepEqual(res.query.terms, ["월세"]);
  assert.deepEqual(res.sensitive, ["소득 금액", "주소"]);
  for (const q of queries) for (const v of Object.values(q)) assert.ok(!v || !/3200|망원/.test(v), `민감 정보가 새었다: ${v}`);
});

test("D24 판단 불가: 찾은 정책이 없거나 판정 단계가 실패하면 cannot_judge이고, 찾은 정책은 추천하지 않는다", async () => {
  const none = await answer(REQ_A, deps(fakeChat({ major: "일자리", terms: [] }).chat, () => emptyPage));
  assert.equal(none.status, "cannot_judge");
  let n = 0;
  const broken: ChatJson = async () => {
    n += 1;
    if (n === 1) return { json: { major: "일자리", keyword: "보조금", terms: [] }, usage: null };
    throw new LlmError("시간 초과");
  };
  const failed = await answer(REQ_A, deps(broken, () => subsidyPage));
  assert.equal(failed.status, "cannot_judge");
  assert.ok(failed.cards.length > 0);
  assert.ok(failed.cards.every((c) => !c.recommend));
  const ok = await answer(REQ_A, deps(fakeChat({ major: "일자리", keyword: "보조금", terms: [] }).chat, () => subsidyPage));
  assert.equal(ok.status, "ok");
});

test("D24 다시 판정: 추가 정보에서 조건을 뽑아 합치고(LLM 1회 추가), 여러 답을 한 번에 반영해 고른 정책만 판정한다", async () => {
  const calls: Message[][] = [];
  const chat: ChatJson = async (messages) => {
    calls.push(messages);
    if (calls.length === 1) return { json: { major: null, school: "대학 졸업", household: 1, sensitive: ["이름"] }, usage: null };
    const ids = [...new Set([...messages[1].content.matchAll(/"id":"([^"]+)"/g)].map((m) => m[1]))];
    return { json: { results: ids.map((id) => ({ id, verdict: "가능", reason: "답을 반영했다", ask_user: null })) }, usage: null };
  };
  const care = (await answer(REQ_A, deps(fakeChat({ major: "일자리", keyword: "보조금", terms: [] }).chat, () => subsidyPage))).cards.find((c) => c.id === CARE.id)!;
  const res = await reJudge(
    {
      question: QUESTION_A,
      profile: { age: 26, job: "0013003" },
      followUp: {
        query: SUBSIDY_QUERY,
        policyIds: [CARE.id, SKILL.id],
        answers: [
          { policyId: CARE.id, question: care.askUser!, answer: "예" },
          { policyId: SKILL.id, question: "응시 예정인가요?", answer: "예" },
        ],
        extra: "홍길동이고 대학 졸업했어요. 혼자 살아요",
      },
    },
    deps(chat, () => subsidyPage),
  );
  assert.equal(calls.length, 3, "조건 뽑기 1회 + 정책마다 판정 1회");
  assert.equal(calls[0][1].content, "홍길동이고 대학 졸업했어요. 혼자 살아요");
  assert.deepEqual(res.profile, { age: 26, job: "0013003", school: "0049007", householdSize: 1 });
  assert.deepEqual(res.sensitive, ["이름"]);
  assert.deepEqual(res.cards.map((c) => [c.id, c.recommend]), [[CARE.id, true], [SKILL.id, true]]);
  // 확인 답은 그 정책의 판정 요청에만 들어간다
  const skillCall = calls.slice(1).find((m) => m[1].content.includes(SKILL.id))!;
  assert.match(skillCall[1].content, /응시 예정인가요\? → 예/);
  const careCall = calls.slice(1).find((m) => m[1].content.includes(CARE.id))!;
  assert.doesNotMatch(careCall[1].content, /응시 예정인가요/);
});

test("판정 캐시(log/065): 같은 조건·같은 정책이면 판정을 다시 부르지 않고, 조건이 다르면 다시 부른다. 실패한 판정은 저장하지 않는다", async () => {
  const judgeCache = createTtlCache<Judgement>(60_000);
  const understanding = { major: "일자리", keyword: "보조금", terms: ["지원금"] };
  const first = fakeChat(understanding);
  const a = await answer(REQ_A, { ...deps(first.chat, () => subsidyPage), judgeCache });
  assert.equal(first.calls.length, 1 + a.cards.length);
  const again = fakeChat(understanding, "불가");
  const b = await answer(REQ_A, { ...deps(again.chat, () => subsidyPage), judgeCache });
  assert.equal(again.calls.length, 1, "이해 단계만 부른다");
  assert.deepEqual(b.cards.map((c) => [c.id, c.verdict]), a.cards.map((c) => [c.id, c.verdict]));
  const older = fakeChat(understanding);
  await answer({ ...REQ_A, profile: { ...REQ_A.profile, age: 27 } }, { ...deps(older.chat, () => subsidyPage), judgeCache });
  assert.ok(older.calls.length > 1, "나이가 다르면 다시 판정한다");

  const blankCache = createTtlCache<Judgement>(60_000);
  let n = 0;
  const empty: ChatJson = async () => (++n === 1 ? { json: understanding, usage: null } : { json: { results: [] }, usage: null });
  await answer(REQ_A, { ...deps(empty, () => subsidyPage), judgeCache: blankCache });
  const retry = fakeChat(understanding);
  await answer(REQ_A, { ...deps(retry.chat, () => subsidyPage), judgeCache: blankCache });
  assert.ok(retry.calls.length > 1, "'판정 결과를 받지 못했다'는 저장하지 않는다");
});

test("한 요청으로 묶어 판정(log/073): 정책이 몇 건이든 판정 1회이고 정책마다 판정이 나온다. 캐시에 있는 정책은 뺀다", async () => {
  const understanding = { major: "일자리", keyword: "보조금", terms: ["지원금"] };
  const { chat, calls } = fakeChat(understanding);
  const judgeCache = createTtlCache<Judgement>(60_000);
  const res = await answer(REQ_A, { ...deps(chat, () => subsidyPage), judgeCache, judgeTogether: true });
  assert.equal(calls.length, 2);
  assert.equal(res.cards.length, 5);
  assert.equal(res.status, "ok");
  for (const c of res.cards) assert.ok(calls[1][1].content.includes(c.id), c.name);
  const again = fakeChat(understanding);
  await answer(REQ_A, { ...deps(again.chat, () => subsidyPage), judgeCache, judgeTogether: true });
  assert.equal(again.calls.length, 1);
});

test("판정 일부만 실패하면(log/073) 성공한 판정은 쓰고 캐시하며, 실패한 정책만 '확인 필요'로 둔다", async () => {
  const understanding = { major: "일자리", keyword: "보조금", terms: ["지원금"] };
  const { chat } = fakeChat(understanding);
  let n = 0;
  const flaky: ChatJson = async (m, o) => {
    if (++n === 3) throw new RateLimitError(5);
    return chat(m, o);
  };
  const judgeCache = createTtlCache<Judgement>(60_000);
  const failures: Error[] = [];
  const res = await answer(REQ_A, { ...deps(flaky, () => subsidyPage), judgeCache, onJudgeFailure: (f) => failures.push(...f) });
  assert.equal(res.status, "ok");
  const skipped = res.cards.filter((c) => /자격 판정을 하지 못했어요/.test(c.reason));
  assert.equal(skipped.length, 1);
  assert.ok(!skipped[0].recommend);
  assert.equal(failures.length, 1);
  const retry = fakeChat(understanding);
  await answer(REQ_A, { ...deps(retry.chat, () => subsidyPage), judgeCache });
  assert.equal(retry.calls.length, 2, "이해 1회 + 실패했던 정책 1회");
});

test("D24 요청 검증: 조건은 모두 선택이고, 있으면 형식을 본다. 다시 판정은 답이나 추가 정보 중 하나가 있어야 한다", () => {
  assert.deepEqual(parseChatRequest({ question: "질문", profile: {} }).profile, {});
  assert.deepEqual(parseChatRequest({ question: "질문" }).profile, {});
  assert.throws(() => parseChatRequest({ question: "질문", profile: [] }), BadRequest);
  assert.throws(() => parseChatRequest({ question: "질문", profile: { special: ["0013001"] } }), BadRequest);
  const onlyExtra = parseChatRequest({ question: "질문", profile: {}, followUp: { query: SUBSIDY_QUERY, policyIds: ["R1", "R1"], answers: [], extra: " 혼자 살아요 " } });
  assert.deepEqual(onlyExtra.followUp, { query: SUBSIDY_QUERY, policyIds: ["R1"], answers: [], extra: "혼자 살아요" });
  assert.throws(() => parseChatRequest({ question: "질문", profile: {}, followUp: { query: SUBSIDY_QUERY, policyIds: ["R1"], answers: [] } }), BadRequest);
});

// 유사 검색(D25, T16): 분야 필터 밖에서 LLM이 뽑은 단어로 더 찾아 합친다
const B_PAGE = parseResponse(readSample("youthcenter/B_list.json"));

test("유사 검색: 같은 대분류만 후보에 합치고 중복은 하나로, 요청에는 단어와 시군구 코드만 간다", async () => {
  const sims: unknown[] = [];
  const { chat } = fakeChat({ major: "일자리", keyword: "보조금", terms: ["지원금", "월세", "지원"] });
  let seen: { matched: { id: string }[]; similar?: string[] } | null = null;
  const rent = B_PAGE.policies.find((p) => p.name === "2026 청년 월세 지원")!;
  const sameMajor = { ...rent, id: "SIM_JOB", name: "유사 검색 일자리 정책", majors: ["일자리"] };
  const otherMajor = { ...rent, id: "SIM_HOUSE", name: "유사 검색 주거 정책", majors: ["주거"] };
  // 지금 방식으로도 나오는 정책(카드 1위)을 유사 검색이 또 돌려주는 경우
  const base = await answer(REQ_A, deps(fakeChat({ major: "일자리", keyword: "보조금", terms: ["지원금", "월세"] }).chat, () => subsidyPage));
  const dup = subsidyPage.policies.find((p) => p.id === base.cards[0].id)!;
  const res = await answer(REQ_A, {
    ...deps(chat, () => subsidyPage),
    similarPolicies: async (q) => {
      sims.push(q);
      return { total: 3, policies: [sameMajor, otherMajor, dup] };
    },
    trace: (t) => (seen = t),
  });
  assert.deepEqual(sims, [{ terms: ["지원금", "월세"], zipCd: "11110" }], "흔한 단어(지원)는 보내지 않는다");
  const t = seen as unknown as { matched: { id: string }[]; similar: string[] };
  assert.deepEqual(t.similar, ["SIM_JOB"], "다른 대분류(주거)는 받지 않는다");
  assert.equal(t.matched.filter((p) => p.id === dup.id).length, 1);
  assert.equal(res.matched, 12);
  // 분야로 찾은 후보가 5건 이상이면 유사 검색 정책은 카드에 나오지 않는다(순위 맨 뒤)
  assert.deepEqual(res.cards.map((c) => c.id), base.cards.map((c) => c.id));
});

test("유사 검색: 분야로 찾은 후보가 모자랄 때만 빈자리를 채운다", async () => {
  const rent = B_PAGE.policies.find((p) => p.name === "2026 청년 월세 지원")!;
  const sameMajor = { ...rent, id: "SIM_JOB", name: "월세 지원금 일자리 정책", majors: ["일자리"] };
  const few = { total: 2, policies: subsidyPage.policies.filter((p) => p.name.includes("취업날개") || p.name.includes("응시료")) };
  const res = await answer(REQ_A, {
    ...deps(fakeChat({ major: "일자리", terms: ["월세", "지원금"] }).chat, () => few),
    similarPolicies: async () => ({ total: 1, policies: [sameMajor] }),
  });
  assert.deepEqual(res.cards.map((c) => c.id).slice(-1), ["SIM_JOB"], "유사 검색 정책이 단어가 더 맞아도 뒤에 온다");
  assert.equal(res.cards.filter((c) => c.id === "SIM_JOB").length, 1);
  assert.ok(res.cards.length > 1 && res.cards.length < 5, "분야 후보가 모자란 경우다");
});

test("유사 검색: 꺼져 있거나 쓸 단어가 없으면(흔한 단어만) 부르지 않고, 실패하면 지금 후보만으로 답한다", async () => {
  let called = 0;
  const similarPolicies = async () => {
    called += 1;
    return { total: 0, policies: [] };
  };
  await answer(REQ_A, { ...deps(fakeChat({ major: "일자리", keyword: "보조금", terms: [] }).chat, () => subsidyPage), similarPolicies });
  await answer(REQ_A, { ...deps(fakeChat({ major: "일자리", keyword: "보조금", terms: ["청년", "지원"] }).chat, () => subsidyPage), similarPolicies });
  assert.equal(called, 0);
  const off = await answer(REQ_A, deps(fakeChat({ major: "일자리", keyword: "보조금", terms: ["지원금"] }).chat, () => subsidyPage));
  const broken = await answer(REQ_A, {
    ...deps(fakeChat({ major: "일자리", keyword: "보조금", terms: ["지원금"] }).chat, () => subsidyPage),
    similarPolicies: async () => {
      throw new DbError("유사 검색 HTTP 404");
    },
  });
  assert.equal(broken.status, "ok");
  assert.deepEqual(broken.cards.map((c) => c.id), off.cards.map((c) => c.id));
});
