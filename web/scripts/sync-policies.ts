// 정책 DB 적재(D18). 온통청년 전체를 페이지로 받아 Supabase policies 표에 덮어쓰고, 원본에서 사라진 정책을 지운다.
// 사람이 로컬에서 실행하거나 GitHub Actions 예약 실행이 돌린다(AI 도구는 실제 키로 실행하지 않는다, AGENTS.md "API 키").
//   cd web && node --env-file=../.env scripts/sync-policies.ts
//   DB 없이 받은 결과만 보기: node --env-file=../.env scripts/sync-policies.ts --dry-run --out ../experiments/db/policies-<날짜>.json
// 필요한 환경변수: YOUTHCENTER_API_KEY, SUPABASE_URL, SUPABASE_SECRET_KEY(--dry-run이면 앞의 것만).
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { safeToPrune, toRow } from "../lib/db/policies.ts";
import type { PolicyRow } from "../lib/db/policies.ts";
import { countRows, deleteOlderThan, upsertRows } from "../lib/db/rest.ts";
import { fetchPage } from "../lib/sources/youthcenter.ts";
import type { Policy } from "../lib/policy/types.ts";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const outPath = args.includes("--out") ? args[args.indexOf("--out") + 1] : undefined;
const youthKey = process.env.YOUTHCENTER_API_KEY;
const db = { url: process.env.SUPABASE_URL ?? "", key: process.env.SUPABASE_SECRET_KEY ?? "" };
if (!youthKey || (!dryRun && (!db.url || !db.key)) || (args.includes("--out") && !outPath)) {
  console.error("사용법: node --env-file=../.env scripts/sync-policies.ts [--dry-run] [--out <파일>]");
  console.error("필요: YOUTHCENTER_API_KEY" + (dryRun ? "" : ", SUPABASE_URL, SUPABASE_SECRET_KEY"));
  process.exit(1);
}

const PAGE_SIZE = 100;
const MAX_PAGES = 200;
const pause = () => new Promise((r) => setTimeout(r, 300));

const started = Date.now();
const syncedAt = new Date().toISOString();
const first = await fetchPage({}, youthKey, 1, fetch, 30_000);
const pages = Math.min(Math.ceil(first.total / PAGE_SIZE), MAX_PAGES);
const byId = new Map<string, Policy>(first.policies.map((p) => [p.id, p]));
for (let page = 2; page <= pages; page++) {
  await pause();
  for (const p of (await fetchPage({}, youthKey, page, fetch, 30_000)).policies) byId.set(p.id, p);
  if (page % 10 === 0) console.error(`${page}/${pages}쪽`);
}
const rows: PolicyRow[] = [...byId.values()].map((p) => toRow(p, syncedAt));
console.error(`온통청년 전체 ${first.total}건 중 ${rows.length}건을 받았다(${pages}쪽)`);

if (outPath) {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(rows, null, 1) + "\n", "utf8");
  console.error(`저장했다: ${outPath}`);
}

if (!dryRun) {
  const before = await countRows(db);
  await upsertRows(db, rows);
  const pruned = safeToPrune(rows.length, before) ? await deleteOlderThan(db, syncedAt) : null;
  const after = await countRows(db);
  console.error(
    `Supabase: 적재 전 ${before}건 → 덮어쓴 ${rows.length}건, ` +
      (pruned === null ? `받은 건수가 적어 지우지 않았다(장애 의심)` : `원본에서 사라진 ${pruned}건 삭제`) +
      ` → 지금 ${after}건 (${Math.round((Date.now() - started) / 1000)}초)`,
  );
  if (pruned === null) process.exitCode = 2;
}
