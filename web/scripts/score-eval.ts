// 저장한 평가 실행 기록을 지금의 정답(lib/eval/cases.ts)으로 다시 채점한다. API를 부르지 않는다.
//   cd web && node scripts/score-eval.ts ../experiments/eval/runs/<파일>.json
import { readFileSync } from "node:fs";
import { CASES } from "../lib/eval/cases.ts";
import { formatReport, scoreRun } from "../lib/eval/score.ts";
import type { Run } from "../lib/eval/score.ts";

const path = process.argv[2];
if (!path) {
  console.error("사용법: node scripts/score-eval.ts <실행 기록 JSON>");
  process.exit(1);
}
const run = JSON.parse(readFileSync(path, "utf8")) as Run;
console.log(formatReport(run, scoreRun(CASES, run)));
