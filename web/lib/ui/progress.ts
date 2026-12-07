// 답을 기다리는 동안 보여 줄 단계. 서버는 끝난 뒤 한 번에 답하므로(api/chat 응답 형식) 지금 단계를 알 수 없어,
// 흐른 시간으로 어림한다. 경계값은 평가 실행의 LLM 호출별 시간(run-eval 보고서 "LLM 호출 평균")에 맞춰 고친다.

export type Stage = { label: string; state: "done" | "now" | "next" };

/** 새 질문: 이해(LLM) → 찾기(DB) → 판정(LLM). startsAt은 그 단계가 시작된다고 보는 시각(밀리초) */
const ASK = [
  { label: "질문 이해하기", startsAt: 0 },
  { label: "정책 찾기", startsAt: 3_000 },
  { label: "자격 판정하기", startsAt: 4_000 },
] as const;

/** 확인 질문 답으로 다시 판정: 이해·찾기 없이 판정만 다시 한다(D21) */
const REJUDGE = [{ label: "답한 내용으로 다시 판정하기", startsAt: 0 }] as const;

export const stagesAt = (elapsedMs: number, kind: "ask" | "rejudge"): Stage[] => {
  const steps = kind === "ask" ? ASK : REJUDGE;
  const now = steps.findLastIndex((s) => elapsedMs >= s.startsAt);
  return steps.map((s, i) => ({ label: s.label, state: i < now ? "done" : i === now ? "now" : "next" }));
};
