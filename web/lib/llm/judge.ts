// D10 2단계: 서술형 자격 조건을 LLM이 판정한다. 실험(judge_experiment.py)의 프롬프트에 log/019의 개선 두 가지를 더했다.
//  1) "불가"는 신청 주체가 기업·기관이거나 원문이 분명히 배제할 때만. 나머지는 "확인 필요".
//  2) 중위소득 기준표를 함께 준다(연봉과 비교하지 못하던 문제).
import { createHash } from "node:crypto";
import type { Profile } from "../chat/types.ts";
import { CODE_NAMES } from "../policy/codes.ts";
import { medianIncomeTable } from "../policy/medianIncome.ts";
import type { Policy, Verdict } from "../policy/types.ts";
import type { TtlCache } from "../sources/cache.ts";
import { LlmError, RateLimitError } from "./client.ts";
import type { ChatJson, Message } from "./client.ts";

export type Judgement = { verdict: Verdict; reason: string; askUser: string | null };

const VERDICTS: readonly Verdict[] = ["가능", "불가", "확인 필요"];

const SYSTEM = `너는 한국 청년 정책 자격 판정 도우미다. 사용자 정보와 정책 목록을 받으면 정책마다 사용자가 지금 신청할 수 있는지 판정한다.
- verdict는 "가능", "불가", "확인 필요" 중 하나다.
- "불가"는 이런 경우에만 쓴다: (1) 기업·사업주·기관이 신청하는 사업이라 청년 개인이 신청할 수 없을 때, (2) 정부·기관 내부 사업이라 개인이 신청하는 절차가 없을 때(시스템 개발, 제도 정비·도입, 운영계획 수립, 앞으로 시행 예정 등), (3) 원문에 적힌 신청 기간·행사 날짜가 오늘보다 앞서 이미 끝났을 때, (4) 정책 원문이 사용자가 알려 준 정보를 분명히 배제할 때.
- 사용자 정보에 없는 일반 항목(나이, 지역, 취업 상태, 학력, 혼인, 소득, 주택, 가구원 수)은 판정 근거로 쓰지 않는다. 그 항목을 몰라서 "확인 필요"로 하지 않는다. 사용자는 결과를 본 뒤 정보를 더 알려 줄 수 있다.
- "가능"은 알려 준 정보가 원문의 대상 조건과 어긋나지 않을 때 쓴다. 다만 대상이 특정 상태·의향·소속(구직자, 귀농 희망자, 특정 대학 재학생, 고립·은둔 청년 등)으로 한정되는데 사용자가 그렇다고 말하지 않았으면 "확인 필요"다. 원문 조건 자체가 애매해도 "확인 필요"다.
- "확인 필요"면 ask_user에 사용자에게 물을 질문을 한 문장으로 쓴다. 그 밖에는 null이다.
- 소득 조건이 "중위소득 몇 %"로 적혀 있으면 함께 준 기준 중위소득 표로 사용자 소득 구간과 비교한다. 구간이 걸쳐 판단할 수 없으면 "확인 필요"다.
- 원문에는 운영 단체·기업·고용주가 갖출 요건과 신청하는 청년이 갖출 요건이 섞여 있다. 청년이 갖출 요건으로만 판정한다(예: "단체 소속 근로자가 자격증 보유"는 청년의 요건이 아니다).
- "사용자가 답한 확인 질문"이 있으면 그 답을 근거로 다시 판정한다. 답이 "모름"이면 "확인 필요"로 두고 무엇을 확인할지 다시 묻는다.
- 정책 원문에 없는 조건을 지어내지 않는다. reason은 원문 근거를 담은 한 문장이다.
- reason은 사용자에게 그대로 보여 주는 문장이다. 해요체로 쉽게 쓰고, "배치되지 않는다·부합한다·해당 여부" 같은 판정 말투 대신 원문 근거를 풀어 쓴다(예: "나이 제한이 없고 예비창업자도 상담받을 수 있어요").
JSON 하나만 출력한다: {"results": [{"id": "...", "verdict": "...", "reason": "...", "ask_user": "..." 또는 null}]}`;

/** 알려 준 항목만 쓴다. 시군구 코드는 넣지 않는다(지역은 서버 필터가 이미 걸렀다) */
const describeProfile = (p: Profile): string =>
  [
    p.age !== undefined && `나이 ${p.age}세`,
    p.job && `취업 상태 ${CODE_NAMES[p.job] ?? p.job}`,
    p.school && `학력 ${CODE_NAMES[p.school] ?? p.school}`,
    p.marital && `혼인 ${CODE_NAMES[p.marital] ?? p.marital}`,
    p.special && p.special.length > 0 && `해당한다고 말한 대상 ${p.special.map((c) => CODE_NAMES[c] ?? c).join("·")}`,
    p.incomeBand && `본인 연 소득 ${p.incomeBand}`,
    p.housing && `주택 ${p.housing}`,
    p.householdSize && `가구원 ${p.householdSize}명`,
  ]
    .filter(Boolean)
    .join(", ") || "알려 준 정보 없음";

/** LLM에 넘길 정책. 코드 요건은 서버가 판정하므로 넣지 않고, 서술형만 넣는다. */
const policyForLlm = (p: Policy) =>
  Object.fromEntries(
    Object.entries({
      id: p.id,
      정책명: p.name,
      운영기관: p.operator,
      설명: p.summary,
      지원내용: p.support,
      나이: p.age ? `${p.age.min}~${p.age.max}세` : "제한 없음",
      소득조건: p.incomeNote,
      추가자격: p.extraQualification,
      참여제한: p.excluded,
    }).filter(([, v]) => v),
  );

/** 정책 id별 (확인 질문, 답). 이어지는 대화(D21)에서만 있다 */
export type Answered = ReadonlyMap<string, readonly { question: string; answer: string }[]>;

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** today: 원문에만 적힌 신청·행사 기간이 지났는지 LLM이 판단하게 넘긴다(log/051). 마감일 칸이 있는 정책은 서버 필터가 이미 거른다 */
export const judgeMessages = (profile: Profile, policies: readonly Policy[], answered?: Answered, today?: Date): Message[] => [
  { role: "system", content: SYSTEM },
  {
    role: "user",
    content: [
      ...(today ? [`오늘: ${ymd(today)}`] : []),
      `사용자 정보: ${describeProfile(profile)}`,
      medianIncomeTable(profile.householdSize),
      `정책 목록:\n${JSON.stringify(policies.map(policyForLlm))}`,
      ...(answered && answered.size > 0
        ? [`사용자가 답한 확인 질문:\n${JSON.stringify([...answered].map(([id, qa]) => ({ id, 답: qa.map((x) => `${x.question} → ${x.answer}`) })))}`]
        : []),
    ].join("\n\n"),
  },
];

/** LLM 출력을 정책 id별 판정으로 바꾼다. 빠지거나 이상한 항목은 "확인 필요"로 둔다(조심하는 쪽). */
export const parseJudgements = (json: unknown, ids: readonly string[]): Map<string, Judgement> => {
  const results = Array.isArray((json as { results?: unknown })?.results) ? (json as { results: unknown[] }).results : [];
  const byId = new Map<string, Judgement>();
  for (const r of results) {
    const o = (r ?? {}) as Record<string, unknown>;
    if (typeof o.id !== "string" || !ids.includes(o.id)) continue;
    const verdict = VERDICTS.includes(o.verdict as Verdict) ? (o.verdict as Verdict) : "확인 필요";
    byId.set(o.id, {
      verdict,
      reason: typeof o.reason === "string" ? o.reason : "",
      askUser: verdict === "확인 필요" && typeof o.ask_user === "string" ? o.ask_user : null,
    });
  }
  for (const id of ids) {
    if (!byId.has(id)) byId.set(id, { verdict: "확인 필요", reason: NOT_RECEIVED, askUser: null });
  }
  return byId;
};

const NOT_RECEIVED = "판정 결과를 받지 못했다";

/**
 * 판정 캐시 키(log/065). 판정에 들어가는 값(날짜, 사용자 정보 문장, 가구원 수, 정책 원문, 그 정책의 확인 답)이 같으면 같은 키다.
 * 해시만 남기므로 캐시에 사용자 값이 그대로 있지 않다. 프롬프트·모델이 바뀌면 새 배포라 서버 메모리도 새로 시작한다.
 */
const cacheKey = (profile: Profile, policy: Policy, answered: Answered | undefined, today: Date | undefined): string =>
  createHash("sha256")
    .update(JSON.stringify([today ? ymd(today) : null, describeProfile(profile), profile.householdSize ?? null, policyForLlm(policy), answered?.get(policy.id) ?? null]))
    .digest("hex");

export type JudgeOptions = {
  answered?: Answered;
  today?: Date;
  /** 있으면 같은 입력의 판정을 다시 부르지 않는다. "받지 못했다"는 저장하지 않는다 */
  cache?: TtlCache<Judgement>;
  /** true면 남은 정책을 한 요청에 넣는다(Provider.judgeTogether, log/073) */
  together?: boolean;
};

/**
 * 기본은 정책마다 따로, 동시에 판정한다(log/065). 5건을 한 번에 넣으면 LLM이 긴 답(추론 포함 약 2,500토큰)을 이어 써야 해서
 * 느리다. 따로 부르면 기다리는 시간은 가장 느린 한 건이다. 분당 한도가 작은 업체는 together로 묶는다.
 * 실패한 요청의 정책은 judged에 없고 이유가 failures에 있다. 성공한 판정은 버리지 않는다(log/073).
 */
export const judge = async (
  profile: Profile,
  policies: readonly Policy[],
  chat: ChatJson,
  { answered, today, cache, together = false }: JudgeOptions = {},
): Promise<{ judged: Map<string, Judgement>; failures: (LlmError | RateLimitError)[] }> => {
  const judged = new Map<string, Judgement>();
  const keyOf = (p: Policy) => cacheKey(profile, p, answered, today);
  const left = policies.filter((p) => {
    const hit = cache?.get(keyOf(p));
    if (hit) judged.set(p.id, hit);
    return !hit;
  });

  const request = async (group: readonly Policy[]) => {
    const own: Answered = new Map(group.flatMap((p) => (answered?.has(p.id) ? [[p.id, answered.get(p.id)!] as const] : [])));
    const results = parseJudgements((await chat(judgeMessages(profile, group, own, today))).json, group.map((p) => p.id));
    for (const p of group) {
      const j = results.get(p.id)!;
      judged.set(p.id, j);
      if (j.reason !== NOT_RECEIVED) cache?.set(keyOf(p), j);
    }
  };
  const groups = together && left.length > 0 ? [left] : left.map((p) => [p]);
  const failures = (await Promise.allSettled(groups.map(request))).flatMap((r) => {
    if (r.status === "fulfilled") return [];
    if (r.reason instanceof LlmError || r.reason instanceof RateLimitError) return [r.reason];
    throw r.reason;
  });
  return { judged, failures };
};

/** 프롬프트 토큰 대략값. 실측 o200k 기준 한국어 1글자 0.46~0.66토큰(log/012). 넉넉히 0.7로 센다. */
export const estimateTokens = (messages: readonly Message[]): number =>
  Math.ceil(messages.reduce((n, m) => n + m.content.length, 0) * 0.7);
