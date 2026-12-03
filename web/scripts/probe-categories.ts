// 사람이 로컬에서 실제 키로 돌리는 진단 스크립트(AI 도구는 실행하지 않는다, AGENTS.md "API 키"). LLM은 부르지 않는다.
//   cd web && node --env-file=../.env scripts/probe-categories.ts [시군구코드, 기본 11110]
// 온통청년을 6번 부른다: 분류 없이 1번 + 대분류(일자리·주거·교육·복지문화·참여권리)마다 1번.
// 평가 첫 실행(2026-12-03)에서 복지문화·참여권리 질문이 후보 0건이었다. 대분류 이름이 API 값과 다른지 본다.
import { buildUrl } from "../lib/sources/youthcenter.ts";
import { MAJOR } from "../lib/llm/vocab.ts";

const apiKey = process.env.YOUTHCENTER_API_KEY;
if (!apiKey) {
  console.error("사용법: node --env-file=../.env scripts/probe-categories.ts [시군구코드]  (.env에 YOUTHCENTER_API_KEY 필요)");
  process.exit(1);
}
const zipCd = process.argv[2] ?? "11110";

type Raw = { result?: { pagging?: { totCount?: number }; youthPolicyList?: Record<string, string>[] } };

for (const lclsfNm of [undefined, ...MAJOR]) {
  const res = await fetch(buildUrl({ zipCd, lclsfNm }, apiKey));
  const body = (await res.json().catch(() => null)) as Raw | null;
  const list = body?.result?.youthPolicyList ?? [];
  const pairs = new Map<string, number>();
  for (const p of list) {
    const k = `${p.lclsfNm} / ${p.mclsfNm}`;
    pairs.set(k, (pairs.get(k) ?? 0) + 1);
  }
  console.log(`\n[${lclsfNm ?? "분류 없음"}] HTTP ${res.status} · 전체 ${body?.result?.pagging?.totCount ?? "?"}건 · 받은 ${list.length}건`);
  for (const [k, n] of [...pairs].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`  ${n}건  ${k}`);
}
