// 질문 한 턴을 가짜 Groq와 저장 샘플로 돌린다. API·Groq를 부르지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { answer, JUDGE_INPUT_BUDGET, reJudge } from "./answer.ts";
import type { Deps } from "./answer.ts";
import { BadRequest, parseChatRequest } from "./validate.ts";
import type { ChatRequest } from "./types.ts";
import type { ChatJson, Message } from "../llm/client.ts";
import { estimateTokens, judgeMessages, parseJudgements } from "../llm/judge.ts";
import { parseUnderstanding } from "../llm/understand.ts";
import { medianIncomeTable } from "../policy/medianIncome.ts";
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
  assert.equal(calls.length, 2);
  assert.equal(res.matched, 11);
  assert.equal(res.cards.length, 5);
  assert.equal(res.more, 6);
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
  assert.deepEqual(efforts, ["low", undefined]);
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
    { question: "q", profile: { age: 26, sggCode: "11", job: "0013003" } },
    { question: "q", profile: { age: 26.5, sggCode: "11110", job: "0013003" } },
    { question: "q", profile: { age: 26, sggCode: "11110", job: "9999999" } },
    { question: "q", profile: { age: 26, sggCode: "11110", job: "0013003", incomeBand: "1억" } },
  ]) {
    assert.throws(() => parseChatRequest(bad), BadRequest);
  }
});

test("trace는 필터 통과 정책 전체와 판정에 넘긴 정책을 알려 주고, 응답 형식은 그대로다 (평가 세트용)", async () => {
  const { chat } = fakeChat({ major: "일자리", minor: null, keyword: "보조금", terms: ["지원금"] });
  let seen: { matched: { id: string }[]; picked: { id: string }[] } | null = null;
  const res = await answer(REQ_A, { ...deps(chat, () => subsidyPage), trace: (t) => (seen = t) });
  assert.ok(seen);
  const t = seen as { matched: { id: string }[]; picked: { id: string }[] };
  assert.equal(t.matched.length, res.matched);
  assert.deepEqual(t.picked.map((p) => p.id), res.cards.map((c) => c.id));
  assert.deepEqual(Object.keys(res).sort(), ["cards", "matched", "more", "query"]);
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
    { ...REQ_A, followUp: { query: SUBSIDY_QUERY, answers: [{ policyId: CARE.id, question: care.askUser!, answer: "예" }] } },
    deps(chat, () => subsidyPage),
  );
  assert.equal(calls.length, 1);
  assert.deepEqual(res.cards.map((c) => [c.id, c.verdict]), [[CARE.id, "가능"]]);
  assert.equal(res.more, 0);
});

test("서버 질문에 '아니오'면 LLM을 부르지 않고 '불가', '모름'이면 '확인 필요'로 남는다", async () => {
  const care = (await answer(REQ_A, deps(fakeChat({ major: "일자리", keyword: "보조금", terms: [] }).chat, () => subsidyPage))).cards.find((c) => c.id === CARE.id)!;
  const no = judgeOnly("가능");
  const resNo = await reJudge({ ...REQ_A, followUp: { query: SUBSIDY_QUERY, answers: [{ policyId: CARE.id, question: care.askUser!, answer: "아니오" }] } }, deps(no.chat, () => subsidyPage));
  assert.equal(no.calls.length, 0);
  assert.equal(resNo.cards[0].verdict, "불가");
  assert.match(resNo.cards[0].reason, /아니오/);
  const unsure = judgeOnly("가능");
  const resUnsure = await reJudge({ ...REQ_A, followUp: { query: SUBSIDY_QUERY, answers: [{ policyId: CARE.id, question: care.askUser!, answer: "모름" }] } }, deps(unsure.chat, () => subsidyPage));
  assert.equal(resUnsure.cards[0].verdict, "확인 필요");
});

test("LLM이 낸 확인 질문의 답은 판정 프롬프트에 정책 번호와 함께 들어간다", async () => {
  const { chat, calls } = judgeOnly("가능");
  const question = "국가기술자격 시험에 응시할 예정인가요?";
  await reJudge({ ...REQ_A, followUp: { query: SUBSIDY_QUERY, answers: [{ policyId: SKILL.id, question, answer: "예" }] } }, deps(chat, () => subsidyPage));
  const prompt = calls[0][1].content;
  assert.ok(prompt.includes("사용자가 답한 확인 질문"));
  assert.ok(prompt.includes(`${question} → 예`));
  assert.ok(prompt.includes(SKILL.id));
});

test("다시 판정할 정책이 검색에서 사라졌으면 그 카드는 빼고, 좁힌 요청에 없으면 넓힌 요청에서 찾는다", async () => {
  const queries: PolicyQuery[] = [];
  const { chat } = judgeOnly("가능");
  const res = await reJudge(
    { ...REQ_A, followUp: { query: SUBSIDY_QUERY, answers: [{ policyId: SKILL.id, question: "질문", answer: "예" }, { policyId: "R9999999999999", question: "질문", answer: "예" }] } },
    deps(chat, (q) => (q.plcyKywdNm ? emptyPage : subsidyPage), queries),
  );
  assert.deepEqual(res.cards.map((c) => c.id), [SKILL.id]);
  assert.deepEqual(queries.map((q) => q.plcyKywdNm ?? null), ["보조금", null]);
});

test("followUp 검증: 검색 요청값은 코드정의서 목록 안, 답은 선택지만 받는다", () => {
  const ok = { query: SUBSIDY_QUERY, answers: [{ policyId: "R2026", question: "해당하나요?", answer: "예" }] };
  assert.deepEqual(parseChatRequest({ ...REQ_A, followUp: ok }).followUp, ok);
  const bad = [
    { ...ok, query: { ...ok.query, major: "아무거나" } },
    { ...ok, query: { ...ok.query, keyword: "서울 사는 26살" } },
    { ...ok, answers: [{ ...ok.answers[0], answer: "연봉 3천" }] },
    { ...ok, answers: [] },
    { ...ok, answers: [{ ...ok.answers[0], policyId: "../x" }] },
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
