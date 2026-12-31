// 사람이 로컬에서 실제 키로 평가 세트를 돌리는 스크립트(AI 도구는 실행하지 않는다, AGENTS.md "API 키").
//   cd web && node --env-file=../.env scripts/run-eval.ts --out ../experiments/eval/runs/<날짜>-groq.json
//   다른 업체(D23): LLM_PROVIDER=gemini LLM_MODEL=<모델> 를 앞에 붙인다(PowerShell은 $env:LLM_PROVIDER="gemini" 먼저).
//   유사 검색(D25)을 켜고 비교: SIMILAR_SEARCH=on 을 앞에 붙인다(PowerShell은 $env:SIMILAR_SEARCH="on" 먼저). 기록에 similar: true가 남는다.
//   특정 질문만: ... scripts/run-eval.ts --out <파일> E01 E03
//   판정 추론 강도 실험(log/063): ... --judge-effort low  (판정 호출만 바꾼다. 이해 호출은 원래 low)
// --out은 폴더가 없으면 만들고 UTF-8로 쓴다(PowerShell의 > 는 UTF-16으로 저장해서 쓰지 않는다). --out이 없으면 기록을 stdout에 찍는다.
// 질문 하나에 온통청년 최대 2회, LLM 2회. 10개면 LLM 약 6만 토큰이고, 분당 한도 때문에 몇 분 걸린다.
// stdout에는 실행 기록(JSON)만, 진행 상황과 채점표는 stderr에 찍는다. 키는 찍지 않는다.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { answer } from "../lib/chat/answer.ts";
import { CASES } from "../lib/eval/cases.ts";
import { formatReport, scoreRun } from "../lib/eval/score.ts";
import type { CaseRun, Run, Tokens } from "../lib/eval/score.ts";
import { chatJson, llmFromEnv } from "../lib/llm/client.ts";
import type { ChatJson, ReasoningEffort } from "../lib/llm/client.ts";
import type { Policy } from "../lib/policy/types.ts";
import { policySourceFromEnv } from "../lib/sources/policies.ts";
import { retryOnRateLimit } from "./retry.ts";

const source = policySourceFromEnv(process.env);
const llm = llmFromEnv(process.env);
if ("error" in source || "error" in llm) {
  console.error("사용법: node --env-file=../.env scripts/run-eval.ts [E01 E02 ...]  (.env에 정책 DB 또는 YOUTHCENTER_API_KEY, LLM 키 필요)");
  if ("error" in source) console.error(source.error);
  if ("error" in llm) console.error(llm.error);
  process.exit(1);
}
const args = process.argv.slice(2);
const outAt = args.indexOf("--out");
const outPath = outAt >= 0 ? args[outAt + 1] : undefined;
if (outAt >= 0 && !outPath) {
  console.error("--out 뒤에 저장할 파일 경로를 적는다");
  process.exit(1);
}
const effortAt = args.indexOf("--judge-effort");
const judgeEffort = effortAt >= 0 ? args[effortAt + 1] : undefined;
const isEffort = (v: string | undefined): v is ReasoningEffort => v === "low" || v === "medium" || v === "high";
if (effortAt >= 0 && !isEffort(judgeEffort)) {
  console.error("--judge-effort 뒤에 low, medium, high 중 하나를 적는다");
  process.exit(1);
}
const only = args.filter((a) => /^E\d+$/.test(a));
const cases = only.length > 0 ? CASES.filter((c) => only.includes(c.id)) : CASES;

// 지금 질문의 LLM 호출 기록. 시간은 분당 한도 대기를 빼려고 재시도 안쪽에서 잰다
let tokens: Tokens[] = [];
const timed: ChatJson = async (messages, options) => {
  const started = Date.now();
  const r = await chatJson(llm)(messages, options);
  tokens.push({ prompt: r.usage?.prompt_tokens ?? 0, completion: r.usage?.completion_tokens ?? 0, seconds: (Date.now() - started) / 1000 });
  return r;
};
const retried = retryOnRateLimit(timed);
// 이해 호출은 추론 강도를 지정하고 판정 호출은 지정하지 않는다(lib/llm/understand.ts, judge.ts). 지정 안 한 호출만 바꾼다
const chat: ChatJson = (messages, options) =>
  retried(messages, isEffort(judgeEffort) && options?.reasoningEffort === undefined ? { ...options, reasoningEffort: judgeEffort } : options);
console.error(`정책 출처: ${source.kind === "db" ? "정책 DB" : "온통청년 API"} · 유사 검색 ${source.similar ? "켬" : "끔"}`);
const run: Run = {
  provider: llm.provider.id,
  model: llm.model,
  source: source.kind,
  similar: Boolean(source.similar),
  ...(isEffort(judgeEffort) && { judgeEffort }),
  startedAt: new Date().toISOString(),
  cases: [],
};

for (const c of cases) {
  console.error(`${c.id} 실행 중`);
  tokens = [];
  let trace: { matched: Policy[]; picked: Policy[]; similar?: string[] } = { matched: [], picked: [] };
  const started = Date.now();
  const record = (r: Partial<CaseRun>): CaseRun => ({
    id: c.id,
    seconds: (Date.now() - started) / 1000,
    tokens,
    understanding: null,
    candidates: trace.matched.map((p) => ({ id: p.id, name: p.name, ...(trace.similar?.includes(p.id) && { similar: true }) })),
    cards: [],
    error: null,
    ...r,
  });
  try {
    const res = await answer(
      { question: c.question, profile: c.profile },
      {
        chat,
        fetchPolicies: source.fetch,
        similarPolicies: source.similar,
        today: new Date(),
        judgeTogether: llm.provider.judgeTogether,
        trace: (t) => (trace = t),
      },
    );
    run.cases.push(record({ understanding: res.query, profile: res.profile, cards: res.cards.map((x) => ({ id: x.id, name: x.name, verdict: x.verdict })) }));
  } catch (e) {
    run.cases.push(record({ error: e instanceof Error ? e.message : String(e) }));
  }
}

const json = JSON.stringify(run, null, 2) + "\n";
if (outPath) {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, json, "utf8");
  console.error(`실행 기록을 저장했다: ${outPath}`);
} else {
  process.stdout.write(json);
}
console.error("\n" + formatReport(run, scoreRun(CASES, run)));
