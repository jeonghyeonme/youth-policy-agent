// 질문 한 턴: 이해(LLM, 조건 뽑기 포함) → 정책 조회 → 필터·순위(D9) → 코드 판정 + 서술형 판정(D10) → 추천·비추천 카드(D24).
// 이어지는 대화(D21, D24): 고른 확인 질문 답과 추가 정보로 그 정책들만 다시 판정한다(reJudge). 새 검색 없이 앞 턴 요청을 다시 쓴다.
// 외부 호출(정책 조회, LLM)은 인자로 받는다. 테스트는 가짜를 넣는다.
import type { ChatJson, LlmError, RateLimitError } from "../llm/client.ts";
import { DbError } from "../db/read.ts";
import type { SimilarQuery } from "../db/read.ts";
import { estimateTokens, judge, judgeMessages } from "../llm/judge.ts";
import type { Answered, Judgement } from "../llm/judge.ts";
import { extractConditions, understand } from "../llm/understand.ts";
import { MAJOR_NAMES } from "../llm/vocab.ts";
import type { Conditions } from "../llm/understand.ts";
import { codeCheck, merge, needsInfo } from "../policy/codeVerdict.ts";
import type { Finding } from "../policy/codeVerdict.ts";
import { CODE_NAMES } from "../policy/codes.ts";
import { dedupe, passesFilter } from "../policy/filter.ts";
import { NATIONWIDE_PROBE, queryCode, regionName } from "../policy/regions.ts";
import { TOP_N, top, usefulTerms } from "../policy/rank.ts";
import type { Policy, Profile as PolicyProfile } from "../policy/types.ts";
import type { TtlCache } from "../sources/cache.ts";
import type { PolicyPage, PolicyQuery } from "../sources/youthcenter.ts";
import type { Card, ChatRequest, ChatResponse, FollowUp, OtherPolicy, Profile, Sensitive } from "./types.ts";

export type Deps = {
  chat: ChatJson;
  fetchPolicies: (query: PolicyQuery) => Promise<PolicyPage>;
  /** 유사 검색(D25). 있으면 분야와 상관없이 LLM이 뽑은 단어로 더 찾아 후보에 합친다. 없으면 지금 방식만 쓴다 */
  similarPolicies?: (query: SimilarQuery) => Promise<PolicyPage>;
  today: Date;
  /** 판정 캐시(log/065). 서버(route)가 인스턴스 하나에 하나를 둔다. 없으면 매번 판정한다(테스트·평가) */
  judgeCache?: TtlCache<Judgement>;
  /** 판정을 한 요청으로 묶을지. 업체 표(Provider.judgeTogether)를 따른다 */
  judgeTogether?: boolean;
  /** 판정 요청이 실패하면 이유를 받는다. 서버(route)가 종류만 로그에 남긴다 */
  onJudgeFailure?: (failures: (LlmError | RateLimitError)[]) => void;
  /** 평가 스크립트용. 필터를 통과한 정책 전체, 판정에 넘긴 정책, 유사 검색으로만 들어온 정책 번호를 받는다. 응답 형식(D14)은 바꾸지 않는다. */
  trace?: (t: { matched: Policy[]; picked: Policy[]; similar?: string[] }) => void;
};

/** 판정 프롬프트 입력 토큰 상한. 분당 8,000토큰 가정에서 출력·이해 단계 몫을 남긴다(D9, groq-models.md). */
export const JUDGE_INPUT_BUDGET = 4_500;

/** 좁힌 요청의 결과가 이보다 적으면 넓혀서 합친다. 순위가 키워드 일치를 앞에 두므로 좁힌 결과가 위에 남는다(D9) */
export const WIDEN_BELOW = 5;

export const toPolicyProfile = (p: Profile): PolicyProfile => ({
  age: p.age,
  region: p.sggCode,
  job: p.job,
  school: p.school,
  marital: p.marital,
  special: p.special,
});

/** 앞 턴까지 모은 조건에 새로 뽑은 조건을 덮는다(새 값 우선). 특화 요건은 합친다 */
export const mergeProfile = (before: Profile, found: Profile): Profile => {
  const special = [...new Set([...(before.special ?? []), ...(found.special ?? [])])];
  return { ...before, ...found, ...(special.length > 0 && { special }) };
};

/**
 * 지역을 모르면 전국 정책만 찾는다(D24). 전국 정책은 모든 시군구 코드를 가지므로 종로구 코드로 조회하고 필터(isNationwide)로 남긴다.
 * 정책 DB·온통청년 요청 형식을 바꾸지 않아도 된다. 시·도만 알면 그 시·도의 첫 시군구 코드로 조회하고 필터로 시·도 전체 정책만 남긴다(log/067).
 */
const zipOf = (p: Profile): string => (p.sggCode ? queryCode(p.sggCode) : NATIONWIDE_PROBE[0]);

const NONE: PolicyPage = { total: 0, policies: [] };

const similarOrSkip = async (deps: Deps, allTerms: string[], zipCd: string): Promise<PolicyPage> => {
  const terms = usefulTerms(allTerms);
  if (!deps.similarPolicies || terms.length === 0) return NONE;
  try {
    return await deps.similarPolicies({ terms, zipCd });
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    return NONE;
  }
};

const SKIPPED: Judgement = { verdict: "확인 필요", reason: "지금은 자격 판정을 하지 못했어요. 원문 조건을 확인해 주세요", askUser: null };

/**
 * 판정이 실패해도(한도·시간 초과·이상한 응답) 찾은 정책은 보여 준다(T10). 성공한 판정은 그대로 쓴다(log/073).
 * 실패한 정책은 서버 코드 판정만 남기고 "확인 필요"로 둔다. 잘못된 "가능"을 만들지 않는 쪽이다(D10).
 * 하나도 판정하지 못했을 때만 failed다(D24 C).
 */
const judgeOrSkip = async (profile: Profile, policies: readonly Policy[], deps: Deps, answered?: Answered): Promise<{ judged: Map<string, Judgement>; failed: boolean }> => {
  if (policies.length === 0) return { judged: new Map(), failed: false };
  const { judged, failures } = await judge(profile, policies, deps.chat, { answered, today: deps.today, cache: deps.judgeCache, together: deps.judgeTogether });
  if (failures.length > 0) deps.onJudgeFailure?.(failures);
  return { judged: new Map(policies.map((p) => [p.id, judged.get(p.id) ?? SKIPPED])), failed: judged.size === 0 };
};

/** 접는 목록에 보낼 나머지 후보 수 상한. 응답 크기를 묶어 둔다(log/061) */
export const OTHERS_MAX = 30;

/** LLM만 "확인 필요"라 하고 코드로 짚을 조건이 없으면 "세부 요건"(log/061) */
const cardNeeds = (p: Policy, f: Finding, pp: PolicyProfile): string[] => {
  const needs = needsInfo(p, pp);
  return f.verdict === "확인 필요" && needs.length === 0 ? ["세부 요건"] : needs;
};

const toOther = (p: Policy, pp: PolicyProfile): OtherPolicy => ({ id: p.id, name: p.name, operator: p.operator, applyEnd: ymd(p.applyEnd), url: p.url, needs: needsInfo(p, pp) });

const toCard = (p: Policy, f: Finding, pp: PolicyProfile): Card => ({
  id: p.id,
  name: p.name,
  operator: p.operator,
  support: p.support.slice(0, 200),
  recommend: f.verdict === "가능",
  verdict: f.verdict,
  reason: f.reason,
  askUser: f.askUser,
  applyEnd: ymd(p.applyEnd),
  url: p.url,
  needs: cardNeeds(p, f, pp),
});

const ymd = (d: Date | null): string | null =>
  d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : null;

/** "○○ 조건에 부합하는 정책들입니다"에 들어갈 조건 이름(D24 E). 코드 값에서만 만든다(LLM 문장을 쓰지 않는다) */
export const describeConditions = (p: Profile): string[] =>
  [
    p.age !== undefined ? `${p.age}세` : null,
    p.sggCode ? (regionName(p.sggCode) ?? null) : null,
    p.job ? CODE_NAMES[p.job] : null,
    p.school ? CODE_NAMES[p.school] : null,
    p.marital ? CODE_NAMES[p.marital] : null,
    ...(p.special ?? []).map((c) => CODE_NAMES[c] ?? null),
    p.incomeBand && p.incomeBand !== "모름" ? `연 소득 ${p.incomeBand}` : null,
    p.housing && p.housing !== "모름" ? p.housing : null,
    p.householdSize ? `${p.householdSize === 6 ? "6명 이상" : `${p.householdSize}명`} 가구` : null,
  ].filter((x): x is string => Boolean(x));

/** 알려 주면 더 정확해지는 정보(D24 D). 소득은 금액이 민감 정보라 묻지 않는다 */
export const missingInfo = (p: Profile): string[] =>
  [
    p.age === undefined && "나이",
    !p.sggCode && "사는 곳",
    !p.job && "취업 상태",
    !p.school && "학력",
    !p.marital && "혼인 여부",
    !p.housing && "주택 소유 여부",
    !p.householdSize && "가구원 수",
  ].filter((x): x is string => Boolean(x));

const respond = (
  base: Pick<ChatResponse, "query" | "matched" | "cards" | "more" | "others">,
  profile: Profile,
  sensitive: Sensitive[],
  failed: boolean,
): ChatResponse => ({
  status: failed || base.cards.length === 0 ? "cannot_judge" : "ok",
  ...base,
  profile,
  conditions: describeConditions(profile),
  askMore: missingInfo(profile),
  sensitive,
  regionScope: profile.sggCode ? "local" : "nationwide",
});

export const answer = async (req: ChatRequest, deps: Deps): Promise<ChatResponse> => {
  const u = await understand(req.question, deps.chat, req.previous);
  const profile = mergeProfile(req.profile, u.profile);
  const pp = toPolicyProfile(profile);

  // 1단계: 요청 좁히기. 좁혀서 몇 건 안 나오면 대분류만으로 한 번 더 불러 합친다(호출 최대 2회).
  // 0건일 때만 넓히던 규칙이 1건만 남은 창업 질문에서 다른 창업 지원을 놓쳤다(log/041).
  const base: PolicyQuery = { zipCd: zipOf(profile), lclsfNm: u.major };
  const narrowed: PolicyQuery = { ...base, mclsfNm: u.minor ?? undefined, plcyKywdNm: u.keyword ?? undefined };
  const filterPage = (page: PolicyPage): Policy[] => dedupe(page.policies.filter((p) => passesFilter(p, pp, deps.today)));
  let matched = filterPage(await deps.fetchPolicies(narrowed));
  if (matched.length < WIDEN_BELOW && (u.minor || u.keyword)) {
    const seen = new Set(matched.map((p) => p.id));
    matched = dedupe([...matched, ...filterPage(await deps.fetchPolicies(base)).filter((p) => !seen.has(p.id))]);
  }

  // 2단계(D25): 중분류·키워드 필터 밖에서 LLM이 뽑은 단어와 닮은 정책을 더 가져와 합친다. 부가 기능이라 실패하면 지금 후보만으로 답한다.
  // 평가(log/057)에서 다른 분야 정책이 들어와 정답을 밀어내서, 같은 대분류만 받고 순위는 분야로 찾은 후보 뒤에 둔다(PM 결정 2026-12-07).
  const similar = await similarOrSkip(deps, u.terms, base.zipCd!);
  const majorNames: readonly string[] = MAJOR_NAMES[u.major];
  const seen = new Set(matched.map((p) => p.id));
  const added = filterPage(similar).filter((p) => !seen.has(p.id) && p.majors.some((m) => majorNames.includes(m)));
  const addedIds = new Set(added.map((p) => p.id));
  matched = dedupe([...matched, ...added]);
  const fromSimilar = matched.filter((p) => addedIds.has(p.id));
  const fromCategory = matched.filter((p) => !addedIds.has(p.id));

  // 3단계: 순위 상위 N건. 유사 검색으로만 들어온 정책은 분야로 찾은 후보가 모자랄 때만 채운다.
  // 판정 프롬프트가 예산을 넘으면 뒤에서부터 줄인다.
  let picked = [...top(fromCategory, pp, u.terms, u.keyword, TOP_N), ...top(fromSimilar, pp, u.terms, u.keyword, TOP_N)].slice(0, TOP_N);
  while (picked.length > 1 && estimateTokens(judgeMessages(profile, picked, undefined, deps.today)) > JUDGE_INPUT_BUDGET) {
    picked = picked.slice(0, -1);
  }

  deps.trace?.({ matched, picked, similar: fromSimilar.map((p) => p.id) });

  const { judged, failed } = await judgeOrSkip(profile, picked, deps);
  const cards = picked.map((p) => toCard(p, merge(codeCheck(p, pp), judged.get(p.id)!), pp));
  // 판정하지 않은 나머지(log/061): 코드로 확실히 안 맞는("불가") 정책은 빼고 순위순으로
  const pickedIds = new Set(picked.map((p) => p.id));
  const rest = matched.filter((p) => !pickedIds.has(p.id) && codeCheck(p, pp)?.verdict !== "불가");
  const others = top(rest, pp, u.terms, u.keyword, OTHERS_MAX).map((p) => toOther(p, pp));

  return respond(
    { query: { major: u.major, minor: u.minor, keyword: u.keyword, terms: u.terms }, matched: matched.length, cards, more: matched.length - cards.length, others },
    profile,
    u.sensitive,
    failed,
  );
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

/**
 * 이어지는 대화(D21, D24): 고른 정책만 다시 판정한다. 추가 정보가 있으면 조건을 뽑아 합친다(LLM 1회 추가).
 * 정책을 못 찾으면(마감·데이터 변경) 그 카드는 뺀다.
 */
export const reJudge = async (req: ChatRequest & { followUp: FollowUp }, deps: Deps): Promise<ChatResponse> => {
  const { query, answers, policyIds, extra } = req.followUp;
  const found: Conditions = extra ? await extractConditions(extra, deps.chat) : { profile: {}, sensitive: [] };
  const profile = mergeProfile(req.profile, found.profile);
  const pp = toPolicyProfile(profile);

  const base: PolicyQuery = { zipCd: zipOf(req.profile), lclsfNm: query.major };
  const narrowed: PolicyQuery = { ...base, mclsfNm: query.minor ?? undefined, plcyKywdNm: query.keyword ?? undefined };
  const byId = new Map<string, Policy>();
  for (const q of query.minor || query.keyword ? [narrowed, base] : [base]) {
    if (policyIds.every((id) => byId.has(id))) break;
    for (const p of (await deps.fetchPolicies(q)).policies) if (policyIds.includes(p.id)) byId.set(p.id, p);
  }
  const policies = policyIds.flatMap((id) => byId.get(id) ?? []);

  const resolved = new Map(policies.map((p) => [p.id, resolveCode(codeCheck(p, pp), answers.filter((a) => a.policyId === p.id))]));
  const toJudge = policies.filter((p) => resolved.get(p.id)!.code?.verdict !== "불가");
  const answered: Answered = new Map(toJudge.map((p) => [p.id, resolved.get(p.id)!.rest.map(({ question, answer }) => ({ question, answer }))]));
  deps.trace?.({ matched: policies, picked: toJudge });

  const { judged, failed } = await judgeOrSkip(profile, toJudge, deps, answered);
  const cards = policies.map((p) => {
    const { code } = resolved.get(p.id)!;
    return toCard(p, code?.verdict === "불가" ? code : merge(code, judged.get(p.id)!), pp);
  });
  return respond({ query: { ...query, terms: [] }, matched: cards.length, cards, more: 0, others: [] }, profile, found.sensitive, failed);
};
