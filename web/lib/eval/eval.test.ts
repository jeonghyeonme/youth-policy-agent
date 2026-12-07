// 평가 세트의 정답 데이터와 채점 규칙. API를 부르지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseChatRequest } from "../chat/validate.ts";
import { readExperiment } from "../test/fixtures.ts";
import { CASES } from "./cases.ts";
import type { EvalCase } from "./cases.ts";
import { formatReport, scoreCase, scoreConditions, scoreRun } from "./score.ts";
import type { CaseRun, Run } from "./score.ts";

test("평가 세트는 질문 15개(log/058)이고, 번호가 겹치지 않으며, 모든 질문이 api/chat 요청 검증을 통과한다", () => {
  assert.equal(CASES.length, 15);
  assert.equal(new Set(CASES.map((c) => c.id)).size, CASES.length);
  for (const c of CASES) assert.doesNotThrow(() => parseChatRequest({ question: c.question, profile: c.profile }), c.id);
});

test("E01·E02의 판정 정답은 Q4 정답표와 같다: 정답표의 정책마다 정확히 한 라벨이 같은 판정으로 맞는다", () => {
  const q4 = readExperiment("q4/labels.json") as { labels: Record<string, Record<string, [string, string]>> };
  const norm = (s: string) => s.replace(/\s+/g, "");
  for (const [q, id] of [["A", "E01"], ["B", "E02"]] as const) {
    const verdicts = CASES.find((c) => c.id === id)!.expect.verdicts;
    for (const [name, [gold]] of Object.entries(q4.labels[q])) {
      const hits = Object.entries(verdicts).filter(([l]) => norm(name).includes(norm(l)));
      assert.equal(hits.length, 1, `${id} ${name}`);
      assert.equal(hits[0][1], gold, `${id} ${name}`);
    }
    assert.equal(Object.keys(verdicts).length, Object.keys(q4.labels[q]).length, id);
  }
});

const CASE: EvalCase = {
  id: "T1",
  question: "테스트",
  profile: { age:26, sggCode: "11110", job: "0013003" },
  expect: {
    major: ["일자리"],
    minor: ["취업"],
    relevant: ["취업날개", "도약장려금", "없는 정책"],
    verdicts: { "취업날개": "가능", "강소기업": "불가", "돌봄보조": "확인 필요" },
  },
};

const RUN: CaseRun = {
  id: "T1",
  seconds: 6,
  tokens: [{ prompt: 400, completion: 100 }, { prompt: 3_500, completion: 1_500 }],
  understanding: { major: "일자리", minor: "창업", keyword: "보조금", terms: [] },
  candidates: [
    { id: "1", name: "2026 취업날개 서비스 지원" },
    { id: "2", name: "2026 서울형 강소기업 육성 지원" },
    { id: "3", name: "사회복지시설 돌봄보조 인력 지원" },
    { id: "4", name: "청년일자리도약장려금" },
  ],
  cards: [
    { id: "1", name: "2026 취업날개 서비스 지원", verdict: "가능" },
    { id: "2", name: "2026 서울형 강소기업 육성 지원", verdict: "가능" },
    { id: "3", name: "사회복지시설 돌봄보조 인력 지원", verdict: "확인 필요" },
  ],
  error: null,
};

test("단계별 채점: 이해(대분류 맞음·중분류 틀림), 찾기(상위/상위 밖/후보에 없음), 판정(일치와 잘못된 '가능')", () => {
  const s = scoreCase(CASE, RUN);
  assert.equal(s.majorOk, true);
  assert.equal(s.minorOk, false);
  assert.deepEqual(s.find, { inTop: ["취업날개"], belowTop: ["도약장려금"], notFound: ["없는 정책"] });
  assert.deepEqual(s.judge, { compared: 3, agree:2, falsePossible: ["2026 서울형 강소기업 육성 지원"] });
  assert.equal(s.tokens, 5_500);
});

test("찾기 정답이 비어 있는 질문은 라벨 전으로 보고, D22 도입 조건(찾기 실패 수)에 넣지 않는다", () => {
  const unlabeled: EvalCase = { ...CASE, id: "T2", expect: { ...CASE.expect, relevant: [] } };
  const run: Run = { provider: "test", model: "fake", startedAt: "2026-12-03", cases: [RUN, { ...RUN, id: "T2" }] };
  const { scores, summary } = scoreRun([CASE, unlabeled], run);
  assert.equal(scores[1].find, null);
  assert.equal(summary.findLabeled, 1);
  assert.equal(summary.findFailed, 1);
  assert.equal(summary.falsePossible,2);
  assert.match(formatReport(run, { scores, summary }), /\| T2 \| 다 채움 \| O \| X \| - \| 라벨 전 \|/);
});

test("실행 중 오류가 난 질문은 이해를 채점하지 않고 평균 토큰에서 빠진다", () => {
  const failed: CaseRun = { ...RUN, understanding: null, cards: [], candidates: [], tokens: [], error: "Groq HTTP 500" };
  const run: Run = { provider: "test", model: "fake", startedAt: "2026-12-03", cases: [RUN, { ...failed, id: "T2" }] };
  const { scores, summary } = scoreRun([CASE, { ...CASE, id: "T2" }], run);
  assert.equal(scores[1].majorOk, null);
  assert.equal(summary.errors, 1);
  assert.equal(summary.avgTokens, 5_500);
});

test("조건 주는 방식(log/058): '글에만'은 보낸 조건이 비어 있고 조건 뽑기 정답이 있으며, 정답 조건도 요청 검증을 통과한다", () => {
  for (const c of CASES.filter((x) => x.mode === "text")) {
    assert.deepEqual(c.profile, {}, c.id);
    assert.ok(c.expect.profile && Object.keys(c.expect.profile).length > 0, c.id);
    assert.doesNotThrow(() => parseChatRequest({ question: c.question, profile: c.expect.profile }), c.id);
  }
  assert.ok(CASES.filter((x) => (x.mode ?? "full") === "full").every((c) => c.profile.age !== undefined));
});

test("조건 뽑기 채점: 정답 조건마다 맞는지 세고, 보내지도 정답에도 없는 조건은 지어낸 것으로 센다", () => {
  const c: EvalCase = { ...CASE, id: "T3", mode: "text", profile: {}, expect: { ...CASE.expect, profile: { age:26, sggCode: "11110", special: ["0014005", "0014002"] } } };
  const r: CaseRun = { ...RUN, id: "T3", profile: { age:27, sggCode: "11110", special: ["0014002", "0014005"], housing: "무주택" } };
  assert.deepEqual(scoreConditions(c, r), { right:2, total: 3, invented: ["housing"] });
  assert.equal(scoreConditions(CASE, RUN), null, "정답 조건이 없으면 채점하지 않는다");
  assert.equal(scoreConditions(c, { ...r, profile: undefined }), null, "예전 기록(조건 없음)은 채점하지 않는다");
  const run: Run = { provider: "test", model: "fake", startedAt: "2026-12-07", cases: [RUN, r] };
  const report = formatReport(run, scoreRun([CASE, c], run));
  assert.match(report, /조건 뽑기 2\/3 · 지어낸 조건 1개/);
  assert.match(report, /글에만\(1개\)/);
  assert.match(report, /\| T3 \| 글에만 \| O \| X \| 2\/3 \(\+housing\) \|/);
});
