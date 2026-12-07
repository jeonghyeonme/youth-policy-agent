// 평가 실행 결과(CaseRun)를 정답(EvalCase)과 비교해 단계별로 채점한다. API를 부르지 않는다.
import type { Profile } from "../chat/types.ts";
import type { Verdict } from "../policy/types.ts";
import type { ConditionMode, EvalCase } from "./cases.ts";

/** seconds: 이 LLM 호출 하나에 걸린 시간(분당 한도 대기 제외). 예전 기록에는 없다 */
export type Tokens = { prompt: number; completion: number; seconds?: number };

/** run-eval이 질문마다 남기는 기록. 가상 인물의 질문과 공공 정책 이름만 담는다. */
export type CaseRun = {
  id: string;
  seconds: number;
  /** LLM 호출 순서대로(이해, 판정) */
  tokens: Tokens[];
  understanding: { major: string; minor: string | null; keyword: string | null; terms: string[] } | null;
  /** 필터를 통과한 정책 전체(순위 전) */
  /** similar: 유사 검색(D25)으로만 들어온 후보 */
  candidates: { id: string; name: string; similar?: true }[];
  /** 판정까지 간 상위 카드 */
  cards: { id: string; name: string; verdict: Verdict }[];
  /** 응답의 조건(보낸 조건 + 질문에서 뽑은 조건, D24). 예전 기록에는 없다 */
  profile?: Profile;
  error: string | null;
};

/** source: 정책을 어디서 읽었나(DB·API). 예전 기록에는 없다 */
/** similar: 유사 검색(D25)을 켰는지. 켜고 끈 두 실행을 비교한다 */
/** judgeEffort: 판정 호출의 추론 강도를 바꿔 돌렸을 때만 적힌다(log/063) */
export type Run = { provider: string; model: string; source?: "db" | "api"; similar?: boolean; judgeEffort?: string; startedAt: string; cases: CaseRun[] };

export type CaseScore = {
  id: string;
  error: string | null;
  majorOk: boolean | null;
  minorOk: boolean | null;
  /** 찾기: relevant가 비면 null(라벨 전) */
  find: { inTop: string[]; belowTop: string[]; notFound: string[] } | null;
  judge: { compared: number; agree: number; falsePossible: string[] };
  mode: ConditionMode;
  /** 조건 뽑기: 정답(expect.profile)이 없거나 기록에 조건이 없으면 null. invented는 글에 없는데 뽑은 조건 이름 */
  conditions: { right: number; total: number; invented: string[] } | null;
  tokens: number;
  seconds: number;
  /** LLM 호출별 시간(이해, 판정). 예전 기록이면 빈 배열 */
  callSeconds: number[];
};

const norm = (s: string): string => s.replace(/\s+/g, "");
const matches = (name: string, label: string): boolean => norm(name).includes(norm(label));

const same = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) && Array.isArray(b) ? JSON.stringify([...a].sort()) === JSON.stringify([...b].sort()) : a === b;

/** 정답 조건마다 응답 조건이 같은지 본다. 보낸 조건(case.profile)에도 정답에도 없는데 응답에 있으면 지어낸 것이다 */
export const scoreConditions = (c: EvalCase, r: CaseRun): CaseScore["conditions"] => {
  const gold = c.expect.profile;
  if (!gold || !r.profile || r.error) return null;
  const got = r.profile as Record<string, unknown>;
  const keys = Object.keys(gold) as (keyof Profile)[];
  const sent = c.profile as Record<string, unknown>;
  return {
    right: keys.filter((k) => same(got[k], gold[k])).length,
    total: keys.length,
    invented: Object.keys(got).filter((k) => !(k in gold) && !(k in sent)),
  };
};

export const scoreCase = (c: EvalCase, r: CaseRun): CaseScore => {
  const u = r.understanding;
  const majorOk = u ? (c.expect.major as readonly string[]).includes(u.major) : null;
  const minorOk = u && c.expect.minor ? (c.expect.minor as readonly (string | null)[]).includes(u.minor) : null;

  const find =
    c.expect.relevant.length === 0
      ? null
      : {
          inTop: c.expect.relevant.filter((l) => r.cards.some((x) => matches(x.name, l))),
          belowTop: c.expect.relevant.filter((l) => !r.cards.some((x) => matches(x.name, l)) && r.candidates.some((x) => matches(x.name, l))),
          notFound: c.expect.relevant.filter((l) => !r.candidates.some((x) => matches(x.name, l))),
        };

  let compared = 0;
  let agree = 0;
  const falsePossible: string[] = [];
  for (const card of r.cards) {
    const label = Object.keys(c.expect.verdicts).find((l) => matches(card.name, l));
    if (label === undefined) continue;
    const gold = c.expect.verdicts[label];
    compared += 1;
    if (card.verdict === gold) agree += 1;
    else if (card.verdict === "가능") falsePossible.push(card.name);
  }

  return {
    id: c.id,
    error: r.error,
    majorOk,
    minorOk,
    find,
    judge: { compared, agree, falsePossible },
    mode: c.mode ?? "full",
    conditions: scoreConditions(c, r),
    tokens: r.tokens.reduce((n, t) => n + t.prompt + t.completion, 0),
    seconds: r.seconds,
    callSeconds: r.tokens.flatMap((t) => (t.seconds === undefined ? [] : [t.seconds])),
  };
};

export type Summary = {
  ran: number;
  errors: number;
  majorOk: number;
  minorScored: number;
  minorOk: number;
  /** 찾기를 라벨한 질문 수와 그중 relevant가 상위 카드에 다 나오지 않은 질문 수(D22 도입 조건) */
  findLabeled: number;
  findFailed: number;
  judgeCompared: number;
  judgeAgree: number;
  falsePossible: number;
  conditionsRight: number;
  conditionsTotal: number;
  conditionsInvented: number;
  avgTokens: number;
  avgSeconds: number;
  /** 질문 이해(첫 호출)·판정(마지막 호출) 평균 초. 호출 시간이 두 번 이상 기록된 질문만, 한 자리 소수 */
  avgUnderstandSeconds: number | null;
  avgJudgeSeconds: number | null;
};

export const summarize = (scores: readonly CaseScore[]): Summary => {
  const ok = scores.filter((s) => s.error === null);
  const avg = (xs: number[]) => (xs.length === 0 ? 0 : Math.round(xs.reduce((a, b) => a + b, 0) / xs.length));
  const labeled = scores.filter((s) => s.find !== null);
  const timed = ok.filter((s) => s.callSeconds.length >= 2);
  const avg1 = (xs: number[]) => (xs.length === 0 ? null : Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10);
  return {
    ran: scores.length,
    errors: scores.length - ok.length,
    majorOk: scores.filter((s) => s.majorOk === true).length,
    minorScored: scores.filter((s) => s.minorOk !== null).length,
    minorOk: scores.filter((s) => s.minorOk === true).length,
    findLabeled: labeled.length,
    findFailed: labeled.filter((s) => s.find !== null && s.find.belowTop.length + s.find.notFound.length > 0).length,
    judgeCompared: scores.reduce((n, s) => n + s.judge.compared, 0),
    judgeAgree: scores.reduce((n, s) => n + s.judge.agree, 0),
    falsePossible: scores.reduce((n, s) => n + s.judge.falsePossible.length, 0),
    conditionsRight: scores.reduce((n, s) => n + (s.conditions?.right ?? 0), 0),
    conditionsTotal: scores.reduce((n, s) => n + (s.conditions?.total ?? 0), 0),
    conditionsInvented: scores.reduce((n, s) => n + (s.conditions?.invented.length ?? 0), 0),
    avgTokens: avg(ok.map((s) => s.tokens)),
    avgSeconds: avg(ok.map((s) => s.seconds)),
    avgUnderstandSeconds: avg1(timed.map((s) => s.callSeconds[0])),
    avgJudgeSeconds: avg1(timed.map((s) => s.callSeconds[s.callSeconds.length - 1])),
  };
};

export const scoreRun = (cases: readonly EvalCase[], run: Run): { scores: CaseScore[]; summary: Summary } => {
  const byId = new Map(cases.map((c) => [c.id, c]));
  const scores = run.cases.flatMap((r) => {
    const c = byId.get(r.id);
    return c ? [scoreCase(c, r)] : [];
  });
  return { scores, summary: summarize(scores) };
};

const MODE_NAME: Record<ConditionMode, string> = { full: "다 채움", text: "글에만", partial: "일부" };

/** 사람이 읽는 표. 키·사용자 정보는 들어 있지 않다(가상 인물의 질문 번호와 정책 이름뿐). */
export const formatReport = (run: Run, result: { scores: CaseScore[]; summary: Summary }): string => {
  const s = result.summary;
  const yn = (b: boolean | null) => (b === null ? "-" : b ? "O" : "X");
  const lines = [
    `평가: ${run.provider} ${run.model}${run.source ? ` · 정책 ${run.source === "db" ? "DB" : "API"}` : ""}${run.judgeEffort ? ` · 판정 추론 ${run.judgeEffort}` : ""} (${run.startedAt})`,
    `이해 대분류 ${s.majorOk}/${s.ran} · 중분류 ${s.minorOk}/${s.minorScored}`,
    `찾기 실패 ${s.findFailed}/${s.findLabeled} (라벨된 질문 중 relevant가 상위 카드에 다 나오지 않음, D22 도입 조건은 3 이상)`,
    `판정 일치 ${s.judgeAgree}/${s.judgeCompared} · 잘못된 "가능" ${s.falsePossible}건`,
    `조건 뽑기 ${s.conditionsRight}/${s.conditionsTotal} · 지어낸 조건 ${s.conditionsInvented}개`,
    ...(["full", "text", "partial"] as const).flatMap((m) => {
      const g = summarize(result.scores.filter((x) => x.mode === m));
      return g.ran === 0 ? [] : [`  ${MODE_NAME[m]}(${g.ran}개): 찾기 실패 ${g.findFailed}/${g.findLabeled} · 판정 일치 ${g.judgeAgree}/${g.judgeCompared} · 잘못된 "가능" ${g.falsePossible}건`];
    }),
    `평균 토큰 ${s.avgTokens} · 평균 ${s.avgSeconds}초 · 오류 ${s.errors}건`,
    ...(s.avgJudgeSeconds === null ? [] : [`LLM 호출 평균: 이해 ${s.avgUnderstandSeconds}초 · 판정 ${s.avgJudgeSeconds}초 (분당 한도 대기 제외)`]),
    "",
    "| 질문 | 조건 | 대분류 | 중분류 | 조건 뽑기 | 찾기(상위/아래/없음) | 판정 일치 | 잘못된 가능 | 토큰 | 오류 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...result.scores.map((c) => {
      const f = c.find ? `${c.find.inTop.length}/${c.find.belowTop.length}/${c.find.notFound.length}` : "라벨 전";
      const cond = c.conditions ? `${c.conditions.right}/${c.conditions.total}${c.conditions.invented.length > 0 ? ` (+${c.conditions.invented.join("·")})` : ""}` : "-";
      return `| ${c.id} | ${MODE_NAME[c.mode]} | ${yn(c.majorOk)} | ${yn(c.minorOk)} | ${cond} | ${f} | ${c.judge.agree}/${c.judge.compared} | ${c.judge.falsePossible.join(", ") || "-"} | ${c.tokens} | ${c.error ?? "-"} |`;
    }),
  ];
  return lines.join("\n");
};
