// 질문 한 턴: 이해(LLM) → 온통청년 호출 → 필터·순위(D9) → 코드 판정 + 서술형 판정(D10) → 카드.
// 이어지는 대화(D21): 확인 질문에 답하면 그 정책만 다시 판정한다(reJudge). 이해 단계·새 검색 없이 앞 턴 요청을 다시 쓴다.
// 외부 호출(온통청년, Groq)은 인자로 받는다. 테스트는 가짜를 넣는다.
import { LlmError, RateLimitError } from "../llm/client.ts";
import type { ChatJson } from "../llm/client.ts";
import { estimateTokens, judge, judgeMessages } from "../llm/judge.ts";
import type { Answered, Judgement } from "../llm/judge.ts";
import { understand } from "../llm/understand.ts";
import { codeCheck, merge } from "../policy/codeVerdict.ts";
import type { Finding } from "../policy/codeVerdict.ts";
import { dedupe, passesFilter } from "../policy/filter.ts";
import { TOP_N, top } from "../policy/rank.ts";
import type { Policy, Profile } from "../policy/types.ts";
import type { PolicyPage, PolicyQuery } from "../sources/youthcenter.ts";
import type { Card, ChatRequest, ChatResponse, FollowUp } from "./types.ts";

export type Deps = {
  chat: ChatJson;
  fetchPolicies: (query: PolicyQuery) => Promise<PolicyPage>;
  today: Date;
  /** 평가 스크립트용. 필터를 통과한 정책 전체와 판정에 넘긴 정책을 받는다. 응답 형식(D14)은 바꾸지 않는다. */
  trace?: (t: { matched: Policy[]; picked: Policy[] }) => void;
};

/** 판정 프롬프트 입력 토큰 상한. 분당 8,000토큰 가정에서 출력·이해 단계 몫을 남긴다(D9, groq-models.md). */
export const JUDGE_INPUT_BUDGET = 4_500;

/** 좁힌 요청의 결과가 이보다 적으면 넓혀서 합친다. 순위가 키워드 일치를 앞에 두므로 좁힌 결과가 위에 남는다(D9) */
export const WIDEN_BELOW = 5;

const toProfile = (p: ChatRequest["profile"]): Profile => ({
  age: p.age,
  region: p.sggCode,
  job: p.job,
  school: p.school,
  marital: p.marital,
  special: p.special,
});

const MISSING: Judgement = { verdict: "확인 필요", reason: "판정 결과를 받지 못했다", askUser: null };

/**
 * 판정 단계가 실패해도(한도·시간 초과·이상한 응답) 찾은 정책은 보여 준다(T10).
 * 서버 코드 판정만 남기고 나머지는 "확인 필요"로 둔다. 잘못된 "가능"을 만들지 않는 쪽이다(D10).
 */
const judgeOrSkip = async (...args: Parameters<typeof judge>): Promise<Map<string, Judgement>> => {
  try {
    return await judge(...args);
  } catch (e) {
    if (!(e instanceof LlmError || e instanceof RateLimitError)) throw e;
    const skipped: Judgement = { verdict: "확인 필요", reason: "지금은 자격 판정을 하지 못했어요. 원문 조건을 확인해 주세요", askUser: null };
    return new Map(args[1].map((p) => [p.id, skipped]));
  }
};

const toCard = (p: Policy, f: Finding): Card => ({
  id: p.id,
  name: p.name,
  operator: p.operator,
  support: p.support.slice(0, 200),
  verdict: f.verdict,
  reason: f.reason,
  askUser: f.askUser,
  applyEnd: ymd(p.applyEnd),
  url: p.url,
});

const ymd = (d: Date | null): string | null =>
  d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : null;

export const answer = async (req: ChatRequest, deps: Deps): Promise<ChatResponse> => {
  const u = await understand(req.question, deps.chat);
  const profile = toProfile(req.profile);

  // 1단계: 요청 좁히기. 좁혀서 몇 건 안 나오면 대분류만으로 한 번 더 불러 합친다(호출 최대 2회).
  // 0건일 때만 넓히던 규칙이 1건만 남은 창업 질문에서 다른 창업 지원을 놓쳤다(log/041).
  const base: PolicyQuery = { zipCd: req.profile.sggCode, lclsfNm: u.major };
  const narrowed: PolicyQuery = { ...base, mclsfNm: u.minor ?? undefined, plcyKywdNm: u.keyword ?? undefined };
  const filterPage = (page: PolicyPage): Policy[] => dedupe(page.policies.filter((p) => passesFilter(p, profile, deps.today)));
  let matched = filterPage(await deps.fetchPolicies(narrowed));
  if (matched.length < WIDEN_BELOW && (u.minor || u.keyword)) {
    const seen = new Set(matched.map((p) => p.id));
    matched = dedupe([...matched, ...filterPage(await deps.fetchPolicies(base)).filter((p) => !seen.has(p.id))]);
  }

  // 3단계: 순위 상위 N건. 판정 프롬프트가 예산을 넘으면 뒤에서부터 줄인다.
  let picked = top(matched, profile, u.terms, u.keyword, TOP_N);
  while (picked.length > 1 && estimateTokens(judgeMessages(req.profile, picked, undefined, deps.today)) > JUDGE_INPUT_BUDGET) {
    picked = picked.slice(0, -1);
  }

  deps.trace?.({ matched, picked });

  const judged = picked.length > 0 ? await judgeOrSkip(req.profile, picked, deps.chat, undefined, deps.today) : new Map<string, Judgement>();
  const cards = picked.map((p) => toCard(p, merge(codeCheck(p, profile), judged.get(p.id) ?? MISSING)));

  return {
    query: { major: u.major, minor: u.minor, keyword: u.keyword, terms: u.terms },
    matched: matched.length,
    cards,
    more: matched.length - cards.length,
  };
};

/**
 * 서버가 낸 확인 질문(특화 요건·모르는 코드 값)은 규칙으로 푼다: "예"면 그 요건을 충족한 것으로, "아니오"면 "불가".
 * 질문 문구가 지금 서버가 내는 질문과 같을 때만 서버 질문으로 본다. 나머지는 LLM이 낸 질문이라 LLM에 답과 함께 넘긴다.
 */
const resolveCode = (code: Finding | null, answers: FollowUp["answers"]): { code: Finding | null; rest: FollowUp["answers"] } => {
  const mine = code?.askUser ? answers.find((a) => a.question === code.askUser) : undefined;
  const rest = answers.filter((a) => a !== mine);
  if (!code || !mine || mine.answer === "모름") return { code, rest };
  if (mine.answer === "예") return { code: null, rest };
  return { code: { verdict: "불가", reason: `확인 질문에 "아니오"라고 답했다(${code.reason})`, askUser: null }, rest };
};

/** 이어지는 대화(D21): 답한 정책만 다시 판정한다. 정책을 못 찾으면(마감·데이터 변경) 그 카드는 뺀다. */
export const reJudge = async (req: ChatRequest & { followUp: FollowUp }, deps: Deps): Promise<ChatResponse> => {
  const { query, answers } = req.followUp;
  const profile = toProfile(req.profile);
  const ids = [...new Set(answers.map((a) => a.policyId))];

  const base: PolicyQuery = { zipCd: req.profile.sggCode, lclsfNm: query.major };
  const narrowed: PolicyQuery = { ...base, mclsfNm: query.minor ?? undefined, plcyKywdNm: query.keyword ?? undefined };
  const found = new Map<string, Policy>();
  for (const q of query.minor || query.keyword ? [narrowed, base] : [base]) {
    if (ids.every((id) => found.has(id))) break;
    for (const p of (await deps.fetchPolicies(q)).policies) if (ids.includes(p.id)) found.set(p.id, p);
  }
  const policies = ids.flatMap((id) => found.get(id) ?? []);

  const resolved = new Map(policies.map((p) => [p.id, resolveCode(codeCheck(p, profile), answers.filter((a) => a.policyId === p.id))]));
  const toJudge = policies.filter((p) => resolved.get(p.id)!.code?.verdict !== "불가");
  const answered: Answered = new Map(toJudge.map((p) => [p.id, resolved.get(p.id)!.rest.map(({ question, answer }) => ({ question, answer }))]));
  deps.trace?.({ matched: policies, picked: toJudge });

  const judged = toJudge.length > 0 ? await judgeOrSkip(req.profile, toJudge, deps.chat, answered, deps.today) : new Map<string, Judgement>();
  const cards = policies.map((p) => {
    const { code } = resolved.get(p.id)!;
    return toCard(p, code?.verdict === "불가" ? code : merge(code, judged.get(p.id) ?? MISSING));
  });
  return { query: { ...query, terms: [] }, matched: cards.length, cards, more: 0 };
};
