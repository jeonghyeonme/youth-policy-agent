// 사람이 로컬에서 실제 키로 평가 세트를 돌리는 스크립트(AI 도구는 실행하지 않는다, AGENTS.md "API 키").
//   cd web && node --env-file=../.env scripts/run-eval.ts --out ../experiments/eval/runs/<날짜>-groq.json
//   다른 업체(D23): LLM_PROVIDER=gemini LLM_MODEL=<모델> 를 앞에 붙인다(PowerShell은 $env:LLM_PROVIDER="gemini" 먼저).
//   유사 검색(D25)을 켜고 비교: SIMILAR_SEARCH=on 을 앞에 붙인다(PowerShell은 $env:SIMILAR_SEARCH="on" 먼저). 기록에 similar: true가 남는다.
//   특정 질문만: ... scripts/run-eval.ts --out <파일> E01 E03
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
const only = args.filter((a, i) => a !== "--out" && i !== outAt + 1 && /^E\d+$/.test(a));
const cases = only.length > 0 ? CASES.filter((c) => only.includes(c.id)) : CASES;

const chat = retryOnRateLimit(chatJson(llm));
console.error(`정책 출처: ${source.kind === "db" ? "정책 DB" : "온통청년 API"} · 유사 검색 ${source.similar ? "켬" : "끔"}`);
const run: Run = { provider: llm.provider.id, model: llm.model, source: source.kind, similar: Boolean(source.similar), startedAt: new Date().toISOString(), cases: [] };

for (const c of cases) {
  console.error(`${c.id} 실행 중`);
  const tokens: Tokens[] = [];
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
        chat: async (messages, options) => {
          const r = await chat(messages, options);
          tokens.push({ prompt: r.usage?.prompt_tokens ?? 0, completion: r.usage?.completion_tokens ?? 0 });
          return r;
        },
        fetchPolicies: source.fetch,
        similarPolicies: source.similar,
        today: new Date(),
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
